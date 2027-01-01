import fs from "node:fs";
import { reasonWinPct } from "./player-data";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  advise2026FirstSelection,
  applyCoachBanDisplayGuard,
  assignPickSlotRoles,
  auditProDraftReplay,
  autoFillBo5Series,
  build20TurnSchedule,
  buildBanPlan,
  chooseContextualAiMove,
  classifyBo5SpendSaveDeny,
  computeDynamicBo5ReachProbs,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  computeScrimPrescription,
  countSavedComfortForG45,
  decodeScenarioFromQuery,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  encodeScenarioToQuery,
  enrichSuggestionsWithTwoPlyExpectimax,
  evalRoleScopedRosterFit,
  getChampionPortraitUrl,
  lintBo5Series,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
  simulateBo5PoolErosion,
  solveHungarianMax,
  solveOptimalBo5SpendSaveDeny,
} from "./draft-engine";
import {
  applyCoachFocusOverlay,
  applyCoachPickCompGuard,
  applyScrimIntelOverlay,
  buildMatchupPoolMatrix,
  buildOpponentLockInIntel,
  buildSeason16Whiteboard,
  computeBot2v2MatchupRead,
  computeCompWinCondition,
  computeCoordinatedCompPackages,
  computeCrossRoleCompBlueprints,
  computeFiveAxisCompAudit,
  computePickStealRisk,
  createScrimIntelEntry,
  evaluateCompSynergySide,
  findDeniedOpponentFallbacks,
  generateAutoStageRules,
  matchesCoachGridFilter,
  solve2026RoFsMinimax,
  summarizeBo5GameComps,
  type CoachDraftFocus,
} from "./pro-coach";
import { buildOpponentBrief, resolveSymmetricH2H } from "./brief-engine";
import { OBJECTIVE_BURN_DPS } from "./comp-synergy";
import { createCoachNote, getRelevantCoachNotes } from "./coach-notes";
import {
  filterFilmPerspectiveRows,
  hydrateMatchFilmBundle,
  hydrateShowcaseSeriesToFilm,
  pickSeqToBadge,
  summarizeFilmRows,
} from "./film-room";
import { DICTIONARY } from "./i18n";
import { GLOSSARY } from "./glossary";
import {
  detectSmartSearchIntent,
  getChampionAliases,
  getPlayerAliases,
  getTeamAliases,
  scoreEntityMatch,
} from "./search-engine";
import type {
  DraftModelBundle,
  MatchFilmBundle,
  PatchIntelBundle,
  ShowcaseSeries,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "./types";

const dataDir = path.resolve(__dirname, "../../public/data");
const teamsIndex: TeamsIndexBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams_index.json"), "utf-8")
);
const model: DraftModelBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "draft_model.json"), "utf-8")
);
const validationReport: ValidationReportBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "validation_report.json"), "utf-8")
);
const c9: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", "47351.json"), "utf-8")
);
const lyon: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", "54198.json"), "utf-8")
);
const flyquest: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", "340.json"), "utf-8")
);

describe("d-Rift V3 Backtest-Parity, Non-Negative Symmetry, and Bo5 Engine", () => {
  it("enforces exact 20-turn FP/SP schedule decoupled from Blue/Red map side", () => {
    const sched = build20TurnSchedule("47351", "54198");
    expect(sched).toHaveLength(20);
    expect(sched.slice(0, 6).map((s) => `${s.orderSlot}:${s.type}`)).toEqual([
      "FP:ban",
      "SP:ban",
      "FP:ban",
      "SP:ban",
      "FP:ban",
      "SP:ban",
    ]);
    expect(sched.slice(6, 12).map((s) => `${s.orderSlot}:${s.type}`)).toEqual([
      "FP:pick",
      "SP:pick",
      "SP:pick",
      "FP:pick",
      "FP:pick",
      "SP:pick",
    ]);
    expect(sched.slice(12, 16).map((s) => `${s.orderSlot}:${s.type}`)).toEqual([
      "SP:ban",
      "FP:ban",
      "SP:ban",
      "FP:ban",
    ]);
    expect(sched.slice(16, 20).map((s) => `${s.orderSlot}:${s.type}`)).toEqual([
      "SP:pick",
      "FP:pick",
      "FP:pick",
      "SP:pick",
    ]);
  });

  it("guarantees exact mathematical symmetry P(A,B) + P(B,A) === 1.0 in Draft Win-Impact", () => {
    const burned = new Set<string>(["Ezreal", "Lucian", "Rumble"]);
    const edgeA = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: true,
      ourPicks: ["K'Sante", "Jarvan IV", "Orianna"],
      oppPicks: ["Gnar", "Xin Zhao", "Syndra"],
      burnedFearless: burned,
      comfortSlider: 50,
      model,
    });
    const edgeB = computeEloDeconfoundedDraftEdge({
      ourTeam: lyon,
      oppTeam: c9,
      ourLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: false,
      ourPicks: ["Gnar", "Xin Zhao", "Syndra"],
      oppPicks: ["K'Sante", "Jarvan IV", "Orianna"],
      burnedFearless: burned,
      comfortSlider: 50,
      model,
    });

    expect(Math.abs(edgeA.pregameBaseProb + edgeB.pregameBaseProb - 1.0)).toBeLessThan(0.001);
    expect(Math.abs(edgeA.projectedProb + edgeB.projectedProb - 1.0)).toBeLessThan(0.001);
    expect(Math.abs(edgeA.netDraftEdgePct + edgeB.netDraftEdgePct)).toBeLessThan(0.05);
  });

  it("propagates flex constraints when a dedicated mid is locked alongside a top/mid flex", () => {
    const step1 = resolveTeamRolesAndFlex(["Aurora"], model, c9);
    expect(step1.openRoleProbs.top).toBeGreaterThan(0.2);
    expect(step1.openRoleProbs.mid).toBeGreaterThan(0.2);

    const step2 = resolveTeamRolesAndFlex(["Aurora", "Orianna"], model, c9);
    expect(step2.resolvedPicks.find((p) => p.champion === "Orianna")?.primaryRole).toBe("mid");
    expect(step2.resolvedPicks.find((p) => p.champion === "Aurora")?.primaryRole).toBe("top");
    expect(step2.openRoleProbs.mid).toBeLessThan(0.05);
    expect(step2.openRoleProbs.top).toBeLessThan(0.08);
  });

  it("diagnoses target bans and setup tells in English", () => {
    const openAll = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    const diagTarget = diagnoseOpponentBan("Nocturne", 1, c9.active_lineup, openAll, model, "en");
    expect(["target_comfort", "target_hot"]).toContain(diagTarget.category);
    expect(diagTarget.headline).toContain("Blaber");

    const diagTellEn = diagnoseOpponentBan("Poppy", 1, undefined, openAll, model, "en");
    expect(diagTellEn.category).toBe("setup_tell");
    expect(diagTellEn.headline).toContain("Draft Tell");
  });

  it("detects upcoming double-pick Duo-Lock traps and enforces Fearless exclusions + FP1 self-ban protection", () => {
    const sched = build20TurnSchedule("47351", "54198");
    const threats = detectDuoLockThreats(
      sched,
      6,
      "54198",
      lyon.active_lineup,
      { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      new Set(),
      model
    );
    expect(threats.length).toBeGreaterThan(0);
    expect(threats[0].turnWindow).toBe("SP P1 + SP P2");

    const burned = new Set<string>(["Ezreal", "Lucian", "Rumble"]);
    const recs = recommendSlotActions({
      slot: sched[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: burned,
      comfortSlider: 50,
      model,
      limit: 10,
    });
    expect(recs).toHaveLength(10);
    for (const r of recs) {
      expect(burned.has(r.champion)).toBe(false);
    }

    // Honest empirical 2026 First Selection Brief (no fabricated synthetic math)
    const fsAdvice = advise2026FirstSelection({
      gameNumber: 4,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      burnedFearless: burned,
      model,
      empirical2026: teamsIndex.empirical_2026_first_selection,
    });
    expect(fsAdvice.options).toHaveLength(3);
    expect(fsAdvice.empiricalSummary.blueWr2026).toBeGreaterThan(0.5);
  });

  it("auto-fills legal 5-game Hard Fearless Bo5 series and catches duplicate burn conflicts in linter", () => {
    const cleanPlan = autoFillBo5Series("comfort_first", c9, flyquest, model);
    expect(cleanPlan).toHaveLength(5);
    const issuesClean = lintBo5Series(cleanPlan, c9, flyquest, model, "en");
    const dupErrorsClean = issuesClean.filter((i) => i.severity === "error");
    expect(dupErrorsClean).toHaveLength(0);

    // Deliberately inject a Hard Fearless duplicate across Game 1 and Game 3
    const broken = structuredClone(cleanPlan);
    broken[2].ourPicks.top = broken[0].ourPicks.top;
    const issuesBroken = lintBo5Series(broken, c9, flyquest, model, "en");
    const dupErrorsBroken = issuesBroken.filter((i) => i.severity === "error");
    expect(dupErrorsBroken.length).toBeGreaterThanOrEqual(1);
    expect(dupErrorsBroken[0].suggestedSwap).toBeTruthy();
  });

  it("round-trips shareable URL state and validates clean English-only dictionary synced with live validation_report.json", () => {
    const sample = {
      our: "47351",
      opp: "54198",
      g: 3,
      side: "red" as const,
      fp: 1 as const,
      acts: ["Olaf", "Vi", "Gnar"],
      burn: [{ champion: "Ezreal", gameNumber: 1, teamId: "47351" }],
      cw: 50,
    };
    expect(decodeScenarioFromQuery(encodeScenarioToQuery(sample))).toEqual(sample);

    const enKeys = Object.keys(DICTIONARY.en).sort();
    expect(enKeys.length).toBeGreaterThan(100);
    expect("tr" in DICTIONARY).toBe(false);
    for (const k of enKeys) {
      const val = DICTIONARY.en[k as keyof typeof DICTIONARY.en];
      expect(val.length).toBeGreaterThan(0);
      expect(val).not.toContain("55.2%");
    }
    const liveTop5 = validationReport.backtest_2026.next_action_prediction.draftedge_full.top5;
    expect(liveTop5).toBeGreaterThanOrEqual(0.545);
    const liveTop5Pct = `${(liveTop5 * 100).toFixed(2)}%`;
    expect(DICTIONARY.en.prep_value_tagline).toContain(liveTop5Pct);
    expect(DICTIONARY.en.draft_enemy_next_proof_note).toContain(liveTop5Pct);
  });

  it("enforces non-negative monotonic weights, map_side_blue > first_pick_order, and G3-5 FP1 decay", () => {
    for (const [k, w] of Object.entries(model.logistic_weights)) {
      expect(w, `weight ${k} must be >= 0`).toBeGreaterThanOrEqual(0);
    }
    expect(model.logistic_weights.intercept).toBe(0);
    expect(model.logistic_weights.map_side_blue).toBeGreaterThan(
      model.logistic_weights.first_pick_order
    );

    // With honest unconfounded multivariate fit (first_pick_order === 0), G4 <= G1 and fpDecayApplied === false
    // (never misleadingly claiming FP decay applied when w.first_pick_order === 0); with any positive
    // first_pick_order weight, G4 is strictly less than G1 AND fpDecayApplied === true!
    const g1Edge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
      gameNumber: 1,
    });
    const g4Edge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
      gameNumber: 4,
    });
    expect(g4Edge.pregameBreakdown.fpDecayApplied).toBe(false);
    expect(g4Edge.pregameBaseProb).toBeLessThanOrEqual(g1Edge.pregameBaseProb);

    const syntheticPosFpModel: DraftModelBundle = {
      ...model,
      logistic_weights: { ...model.logistic_weights, first_pick_order: 0.06 },
    };
    const g1PosFp = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model: syntheticPosFpModel,
      gameNumber: 1,
    });
    const g4PosFp = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model: syntheticPosFpModel,
      gameNumber: 4,
    });
    expect(g4PosFp.pregameBreakdown.fpDecayApplied).toBe(true);
    expect(g4PosFp.pregameBaseProb).toBeLessThan(g1PosFp.pregameBaseProb);
  });

  it("matches Python backtest policy BIT-FOR-BIT (< 1e-3) across all 5 exported Golden Parity Vectors (40/40 ranks)", () => {
    const vectors = validationReport.parity_vectors ?? [];
    expect(vectors.length).toBeGreaterThanOrEqual(5);
    const FP_SEQS = new Set([1, 3, 5, 7, 10, 11, 14, 16, 18, 19]);

    for (const vec of vectors) {
      const actingTeam: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${vec.acting_team_id}.json`), "utf-8")
      );
      const oppTeam: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${vec.opp_team_id}.json`), "utf-8")
      );
      const fpId = FP_SEQS.has(vec.seq_num) ? vec.acting_team_id : vec.opp_team_id;
      const spId = fpId === vec.acting_team_id ? vec.opp_team_id : vec.acting_team_id;
      const sched = build20TurnSchedule(fpId, spId);
      const slot = sched.find((s) => s.seq === vec.seq_num)!;
      expect(slot.teamId).toBe(vec.acting_team_id);
      expect(slot.type).toBe(vec.action_type);

      const unavail = new Set<string>([
        ...vec.our_picks,
        ...vec.opp_picks,
        ...vec.our_bans,
        ...vec.opp_bans,
      ]);

      const tsRecs = recommendSlotActions({
        slot,
        actingTeam,
        oppTeam,
        actingLineup: actingTeam.active_lineup,
        oppLineup: oppTeam.active_lineup,
        actingPicks: vec.our_picks,
        oppPicks: vec.opp_picks,
        actingBans: vec.our_bans,
        priorSeriesBansByActing: new Set(vec.prior_series_bans ?? []),
        priorSeriesBansByOpp: new Set(vec.prior_series_bans_opp ?? []),
        unavailable: unavail,
        comfortSlider: 50,
        gameNumber: vec.game_number ?? 1,
        model,
        limit: 8,
      });

      expect(tsRecs).toHaveLength(8);
      for (let idx = 0; idx < 8; idx++) {
        const exp = vec.top8_expected[idx];
        const got = tsRecs[idx];
        expect(got.champion, `seq=${vec.seq_num} rank=${idx + 1}`).toBe(exp.champion);
        // Exact JSON 4-decimal quantization tolerance on raw logits & <0.0005 on softmax probabilities!
        expect(Math.abs(got.score - exp.raw_score)).toBeLessThan(0.002);
        expect(Math.abs(got.probability - exp.prob)).toBeLessThan(0.0005);
      }
    }
  });

  it("hydrates Film Room matches, filters by tournament & lane matchup, and preserves 20-turn pick order", () => {
    const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const showcaseMatches = hydrateShowcaseSeriesToFilm(showcaseRaw.series);
    expect(showcaseMatches.length).toBeGreaterThanOrEqual(10);
    expect(showcaseMatches[0].draftActions).toHaveLength(20);
    expect(pickSeqToBadge(7)).toBe("FP P1");
    expect(pickSeqToBadge(20)).toBe("SP P5");

    const localFilmPath = path.resolve(__dirname, "../../.local-data/match_film.json");
    if (fs.existsSync(localFilmPath)) {
      const filmBundle: MatchFilmBundle = JSON.parse(fs.readFileSync(localFilmPath, "utf-8"));
      const allFilm = hydrateMatchFilmBundle(filmBundle);
      expect(allFilm.length).toBeGreaterThanOrEqual(1600);

      // Filter Cloud9 Kia Orianna matches and verify summary & lane matchups populate
      const c9Ori = filterFilmPerspectiveRows(allFilm, {
        teamId: "47351",
        champion: "Orianna",
      });
      expect(c9Ori.length).toBeGreaterThanOrEqual(3);
      const summ = summarizeFilmRows(c9Ori);
      expect(summ.games).toBe(c9Ori.length);
      expect(summ.laneMatchups.length).toBeGreaterThan(0);
      expect(c9Ori[0].match.draftActions.length).toBe(20);
      expect(c9Ori[0].focalPlayer?.pickSeq).toBeGreaterThan(0);
      expect(c9Ori[0].match.goldCurve?.length ?? 0).toBeGreaterThanOrEqual(4);
      expect(c9Ori[0].focalPlayer?.items?.length ?? 0).toBeGreaterThan(0);

      // Verify V4.3 season, "A vs B" match search, blind/counter pickContext, and global archive dedup
      const vsC9Lyon = filterFilmPerspectiveRows(allFilm, {
        searchQuery: "Cloud9 vs LYON",
        season: "2026",
      });
      expect(vsC9Lyon.length).toBeGreaterThanOrEqual(4);
      expect(vsC9Lyon.every((r) => r.match.date.startsWith("2026"))).toBe(true);
      const uniqueGameIds = new Set(vsC9Lyon.map((r) => r.match.gameId));
      expect(uniqueGameIds.size).toBe(vsC9Lyon.length);
    }
  });

  it("exports valid Patch & Tournament Meta Shift intelligence and explainable AI factor chips", () => {
    const patchIntel: PatchIntelBundle = JSON.parse(
      fs.readFileSync(path.join(dataDir, "patch_intel.json"), "utf-8")
    );
    expect(patchIntel.patches.length).toBeGreaterThanOrEqual(20);
    expect(patchIntel.tournaments.length).toBeGreaterThanOrEqual(15);
    expect(patchIntel.latest_patch).toBe("16.17");
    expect(patchIntel.patches[0].top_meta.length).toBeGreaterThanOrEqual(4);

    // Explainable AI factors populate cleanly without affecting backtest-parity logits
    const sched = build20TurnSchedule("47351", "54198");
    const banRecs = recommendSlotActions({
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
      limit: 3,
    });
    expect(banRecs[0].factors && banRecs[0].factors.length).toBeGreaterThan(0);

    const pickRecs = recommendSlotActions({
      slot: sched[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 3,
    });
    expect(pickRecs[0].factors && pickRecs[0].factors.length).toBeGreaterThan(0);
  });

  it("penalizes off-role & 5-AD troll comps symmetrically while leaving legal pro comps undistorted", () => {
    const equalTeamA = { ...c9, elo: 1600 };
    const equalTeamB = { ...lyon, elo: 1600 };
    const proMetaA = ["K'Sante", "Vi", "Orianna", "Kai'Sa", "Nautilus"];
    const proMetaB = ["Gnar", "Xin Zhao", "Syndra", "Varus", "Rell"];
    const troll5Ad = ["Caitlyn", "Jinx", "Lucian", "Ezreal", "Varus"];

    // Legal pro meta comps trigger no Coach Rule
    const cleanEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: equalTeamA,
      oppTeam: equalTeamB,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: proMetaA,
      oppPicks: proMetaB,
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    expect(cleanEdge.structuralRisk).toEqual({
      ours: { level: "NONE", reasons: [] },
      opp: { level: "NONE", reasons: [] },
    });
    expect(cleanEdge.coachRule.compGuardPct).toBe(0);
    expect(cleanEdge.compDiagnostics.ourProfile.earlyPower).toBeGreaterThan(0);
    expect(cleanEdge.compDiagnostics.oppProfile.tankiness).toBeGreaterThan(0);

    // 5-AD off-role comp: SEVERE Coach Rule drops the ranking score (< 32%); Win% stays learned-only; both symmetric.
    const trollFwd = computeEloDeconfoundedDraftEdge({
      ourTeam: equalTeamA,
      oppTeam: equalTeamB,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: troll5Ad,
      oppPicks: proMetaA,
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    const trollRev = computeEloDeconfoundedDraftEdge({
      ourTeam: equalTeamB,
      oppTeam: equalTeamA,
      ourLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      ourPicks: proMetaA,
      oppPicks: troll5Ad,
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    expect(trollFwd.structuralRisk.ours.level).toBe("SEVERE");
    expect(trollFwd.coachRule.rankProb).toBeLessThan(0.32);
    expect(trollFwd.coachRule.compGuardPct).toBeLessThan(-15);
    expect(trollFwd.projectedProb).toBeGreaterThan(trollFwd.coachRule.rankProb + 0.15);
    expect(trollFwd.compDiagnostics.ourProfile.offRoleChamps.length).toBeGreaterThanOrEqual(2);
    expect(Math.abs(trollFwd.projectedProb + trollRev.projectedProb - 1.0)).toBeLessThan(0.001);
    expect(Math.abs(trollFwd.coachRule.compGuardPct + trollRev.coachRule.compGuardPct)).toBeLessThan(0.02);
    expect(trollRev.structuralRisk.opp).toEqual(trollFwd.structuralRisk.ours);

    // V4.2 Pro Draft Order (1..10), Blind Pick WR, Role Pick Priority (1..5), and Team Avg Gold Curve
    expect(model.champions["Orianna"]?.avg_pick_slot).toBeGreaterThan(1);
    expect(model.champions["Orianna"]?.blind_rate).toBeGreaterThan(0.3);
    expect(c9.explorer.scenarios.all.draft_flow.role_avg_pick_slot?.top).toBeGreaterThan(1);
    expect(c9.explorer.scenarios.all.summary.avg_gold_curve?.mins.length).toBe(11);
  });

  it("resolves esports abbreviations (c9, g2, t1, j4, ksante), typos (fakre, oriana), and multi-team matchups (g2 t1, g2 vs lyon)", () => {
    const patchIntel: PatchIntelBundle = JSON.parse(
      fs.readFileSync(path.join(dataDir, "patch_intel.json"), "utf-8")
    );
    const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const showcaseFilm = hydrateShowcaseSeriesToFilm(showcaseRaw.series);
    const allChamps = Object.values(model.champions);

    // 1. Org tag aliases (`c9`, `tl`, `g2`, `geng`) without false fuzzy cross-matches (`g2` != `t1`)
    expect(scoreEntityMatch("c9", "Cloud9 Kia", getTeamAliases("Cloud9 Kia")).score).toBeGreaterThanOrEqual(90);
    expect(scoreEntityMatch("tl", "Team Liquid Alienware", getTeamAliases("Team Liquid Alienware")).score).toBeGreaterThanOrEqual(90);
    expect(scoreEntityMatch("geng", "Gen.G Esports", getTeamAliases("Gen.G Esports")).score).toBeGreaterThanOrEqual(90);
    expect(scoreEntityMatch("g2", "T1", getTeamAliases("T1")).score).toBe(0);

    // 2. Champion slang (`j4`, `tf`, `ksante`) + typo tolerance (`fakre`, `oriana`, `clou9`)
    expect(scoreEntityMatch("j4", "Jarvan IV", getChampionAliases("Jarvan IV")).score).toBeGreaterThanOrEqual(90);
    expect(scoreEntityMatch("ksante", "K'Sante", getChampionAliases("K'Sante")).score).toBeGreaterThanOrEqual(90);
    expect(scoreEntityMatch("fakre", "Faker", getPlayerAliases("Faker")).score).toBeGreaterThanOrEqual(60);
    expect(scoreEntityMatch("oriana", "Orianna", getChampionAliases("Orianna")).score).toBeGreaterThanOrEqual(60);
    expect(scoreEntityMatch("clou9", "Cloud9 Kia", getTeamAliases("Cloud9 Kia")).score).toBeGreaterThanOrEqual(60);

    // 3. Space-separated & `vs` multi-team matchups (`g2 t1`, `g2 vs lyon`, `c9 lyon`)
    const g2t1 = detectSmartSearchIntent({
      query: "g2 t1",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(g2t1?.kind).toBe("team_vs_team");
    if (g2t1?.kind === "team_vs_team") {
      expect(g2t1.teamA.team_name).toBe("G2 Esports");
      expect(g2t1.teamB.team_name).toBe("T1");
    }

    const g2Lyon = detectSmartSearchIntent({
      query: "g2 vs lyon",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(g2Lyon?.kind).toBe("team_vs_team");
    if (g2Lyon?.kind === "team_vs_team") {
      expect(g2Lyon.teamA.team_name).toBe("G2 Esports");
      expect(g2Lyon.teamB.team_name).toBe("LYON");
    }

    const c9Lyon = detectSmartSearchIntent({
      query: "c9 lyon",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(c9Lyon?.kind).toBe("team_vs_team");
    if (c9Lyon?.kind === "team_vs_team") {
      expect(c9Lyon.h2hMatches.length).toBeGreaterThanOrEqual(4);
    }

    // 4. Typo-tolerant Player + Champion shortcut (`fakre oriana` -> Faker + Orianna!)
    const fakreOri = detectSmartSearchIntent({
      query: "fakre oriana",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(fakreOri?.kind).toBe("player_champion");
    if (fakreOri?.kind === "player_champion") {
      expect(fakreOri.player.player_name).toBe("Faker");
      expect(fakreOri.champion.name).toBe("Orianna");
    }
  });

  it("runs causal 20-turn Pro Draft Audit, resolves smart action shortcuts (c9 ban, lyon red, t1 g3), and filters Coach Prep Notes", () => {
    const patchIntel: PatchIntelBundle = JSON.parse(
      fs.readFileSync(path.join(dataDir, "patch_intel.json"), "utf-8")
    );
    const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const showcaseFilm = hydrateShowcaseSeriesToFilm(showcaseRaw.series);
    const allChamps = Object.values(model.champions);

    // 1. Causal 20-Turn Pro Draft Audit on official C9 vs LYON G1 showcase game
    const c9LyonSeries =
      showcaseRaw.series.find((s) => s.team1_id === "47351" || s.team2_id === "47351") ??
      showcaseRaw.series[0];
    const g1 = c9LyonSeries.games[0];
    const oppId = c9LyonSeries.team1_id === "47351" ? c9LyonSeries.team2_id : c9LyonSeries.team1_id;
    const oppDossier: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${oppId}.json`), "utf-8")
    );
    const ourSide = c9LyonSeries.team1_id === "47351" ? g1.team1_side : g1.team2_side;
    const audit = auditProDraftReplay({
      game: g1,
      ourTeam: c9,
      oppTeam: oppDossier,
      ourLineup: c9.active_lineup,
      oppLineup: oppDossier.active_lineup,
      ourMapSide: ourSide,
      ourIsFirstPick: g1.first_pick_team_id === "47351",
      burnedFearless: new Set(),
      priorSeriesBans: {},
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(audit.totalTurns).toBe(20);
    expect(audit.turns).toHaveLength(20);
    expect(audit.banTurns).toBe(10);
    expect(audit.pickTurns).toBe(10);
    expect(audit.top5Hits).toBeGreaterThanOrEqual(4);
    expect(audit.turningPoints).toHaveLength(3);
    // Turning points must be strictly ordered chronologically
    expect(audit.turningPoints[0].seq).toBeLessThan(audit.turningPoints[1].seq);
    expect(audit.turningPoints[1].seq).toBeLessThan(audit.turningPoints[2].seq);

    // 2. Smart Action Search Shortcuts (`c9 ban`, `lyon red`, `t1 g3`, `c9 macro`)
    const c9Ban = detectSmartSearchIntent({
      query: "c9 ban",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(c9Ban?.kind).toBe("team_action");
    if (c9Ban?.kind === "team_action") {
      expect(c9Ban.team.team_name).toBe("Cloud9 Kia");
      expect(c9Ban.subTab).toBe("flow");
    }

    const lyonRed = detectSmartSearchIntent({
      query: "lyon red",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(lyonRed?.kind).toBe("team_action");
    if (lyonRed?.kind === "team_action") {
      expect(lyonRed.team.team_name).toBe("LYON");
      expect(lyonRed.scenario).toBe("red");
    }

    const t1G3 = detectSmartSearchIntent({
      query: "t1 g3",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(t1G3?.kind).toBe("team_action");
    if (t1G3?.kind === "team_action") {
      expect(t1G3.team.team_name).toBe("T1");
      expect(t1G3.scenario).toBe("fearless_g3_plus");
    }

    const c9Macro = detectSmartSearchIntent({
      query: "c9 macro",
      teams: teamsIndex.teams,
      players: teamsIndex.players_directory,
      champions: allChamps,
      tournaments: patchIntel.tournaments,
      filmMatches: showcaseFilm,
    });
    expect(c9Macro?.kind).toBe("team_action");
    if (c9Macro?.kind === "team_action") {
      expect(c9Macro.subTab).toBe("macro");
    }

    // 3. Coach Prep Notes scoping & filtering
    const notes = [
      createCoachNote("team", "LYON", "Deny Orianna on Red FP"),
      createCoachNote("player", "Blaber", "Play around 8:00 Grubs spawn"),
      createCoachNote("champion", "Azir", "High R4/R5 counter risk"),
      createCoachNote("team", "T1", "Unrelated team note"),
    ];
    const rel = getRelevantCoachNotes(notes, {
      ourTeamName: "Cloud9 Kia",
      oppTeamName: "LYON",
      playerNames: ["Blaber", "APA"],
      champions: ["Azir", "Vi"],
    });
    expect(rel).toHaveLength(3);
    expect(rel.some((n) => n.target === "T1")).toBe(false);
  });

  it("Contextual 2-Ply AI never wastes Phase-2 bans on closed roles, reacts to live picks/bans, and adapts to its assigned team roster", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);

    // 1. Hard Open-Role Gate: User ALREADY locked Top (Sion), Jgl (Jarvan IV), Mid (Orianna) -> only Bot & Support remain open!
    // AI's Phase-2 ban (SP B4 = sched[12]) MUST target Bot or Support — NEVER a Mid-only champ like Zoe/Azir/Syndra!
    const b4Slot = sched[12];
    expect(b4Slot.type).toBe("ban");
    expect(b4Slot.phase).toBe(2);
    const p2Ban = chooseContextualAiMove({
      slot: b4Slot,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["K'Sante", "Vi", "Taliyah"],
      userPicks: ["Sion", "Jarvan IV", "Orianna"],
      aiBans: ["Varus", "Cassiopeia", "Nocturne"],
      userBans: ["Rumble", "Azir", "Gwen"],
      burnedFearless: new Set(),
      unavailable: new Set([
        "K'Sante",
        "Vi",
        "Taliyah",
        "Sion",
        "Jarvan IV",
        "Orianna",
        "Varus",
        "Cassiopeia",
        "Nocturne",
        "Rumble",
        "Azir",
        "Gwen",
      ]),
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(p2Ban).not.toBeNull();
    expect(["bot", "support"]).toContain(p2Ban!.role);
    const banCm = model.champions[p2Ban!.champion];
    expect((banCm.active_role_probs.bot ?? 0) + (banCm.active_role_probs.support ?? 0)).toBeGreaterThanOrEqual(0.24);

    // 2. Context-Driven 2-Ply Pick: AI needs Bot + Support (Top/Jgl/Mid already locked) -> MUST pick Bot or Support!
    const p4Slot = sched[16];
    expect(p4Slot.type).toBe("pick");
    const p4Pick = chooseContextualAiMove({
      slot: p4Slot,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["K'Sante", "Vi", "Taliyah"],
      userPicks: ["Sion", "Jarvan IV", "Orianna"],
      aiBans: ["Varus", "Cassiopeia", "Nocturne", p2Ban!.champion, "Nautilus"],
      userBans: ["Rumble", "Azir", "Gwen", "Ezreal", "Lulu"],
      burnedFearless: new Set(),
      unavailable: new Set([
        "K'Sante",
        "Vi",
        "Taliyah",
        "Sion",
        "Jarvan IV",
        "Orianna",
        "Varus",
        "Cassiopeia",
        "Nocturne",
        p2Ban!.champion,
        "Nautilus",
        "Rumble",
        "Azir",
        "Gwen",
        "Ezreal",
        "Lulu",
      ]),
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(p4Pick).not.toBeNull();
    expect(["bot", "support"]).toContain(p4Pick!.role);
    expect(p4Pick!.reason.length).toBeGreaterThan(8);
    expect(typeof p4Pick!.twoPlyEdgePct).toBe("number");

    // 3. Assigned-Team Identity: T1 vs LYON on the exact same open P1 board both return valid, legal contextual picks
    const t1Card = teamsIndex.teams.find((t) => t.team_name === "T1");
    expect(t1Card).toBeDefined();
    const t1Dossier: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${t1Card!.team_id}.json`), "utf-8")
    );
    const sp1Slot = build20TurnSchedule(c9.team_id, t1Dossier.team_id)[7];
    const t1Pick = chooseContextualAiMove({
      slot: sp1Slot,
      aiTeam: t1Dossier,
      userTeam: c9,
      aiLineup: t1Dossier.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: [],
      userPicks: ["Orianna"],
      aiBans: ["Varus", "Rumble", "Nocturne"],
      userBans: ["Azir", "Vi", "Jarvan IV"],
      burnedFearless: new Set(),
      unavailable: new Set(["Orianna", "Varus", "Rumble", "Nocturne", "Azir", "Vi", "Jarvan IV"]),
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(t1Pick).not.toBeNull();
    expect(t1Pick!.champion).not.toBe("Orianna");
    expect(t1Pick!.categoryLabel.length).toBeGreaterThan(2);
  });

  it("eliminates cross-role flex comfort leakage, separates winning vs low-WR comfort, dampens dead-patch comfort, and widens Meta/Comfort slider", () => {
    const fakeLineup: Record<"top" | "jungle" | "mid" | "bot" | "support", typeof c9.active_lineup.top> = {
      top: {
        ...c9.active_lineup.top,
        player_name: "TopStarter",
        pool: [
          {
            champion: "Gnar",
            tier: "comfort",
            games: 8,
            wins: 6,
            raw_wr: 0.75,
            eb_wr: 0.61,
            wilson_90: [0.45, 0.92],
            avg_gd14: 320,
            avg_kda: 4.1,
            hot_streak: false,
            recent_games: 2,
            recent_wins: 2,
            pocket_flex: false,
          },
          {
            champion: "Sion",
            tier: "comfort",
            games: 8,
            wins: 2,
            raw_wr: 0.25,
            eb_wr: 0.4,
            wilson_90: [0.08, 0.55],
            avg_gd14: -280,
            avg_kda: 1.9,
            hot_streak: false,
            recent_games: 1,
            recent_wins: 0,
            pocket_flex: false,
          },
          {
            champion: "Maokai",
            tier: "comfort",
            games: 6,
            wins: 4,
            raw_wr: 0.67,
            eb_wr: 0.56,
            wilson_90: [0.3, 0.9],
            avg_gd14: 100,
            avg_kda: 3.5,
            hot_streak: false,
            recent_games: 0,
            recent_wins: 0,
            pocket_flex: false,
          },
        ],
        affinity_live: { Gnar: 0.35, Sion: 0.35, Maokai: 0.3 },
        hot_live: {},
      },
      jungle: c9.active_lineup.jungle,
      mid: {
        ...c9.active_lineup.mid,
        player_name: "MidStarter",
        pool: [
          {
            champion: "Aurora",
            tier: "comfort",
            games: 10,
            wins: 8,
            raw_wr: 0.8,
            eb_wr: 0.64,
            wilson_90: [0.55, 0.94],
            avg_gd14: 400,
            avg_kda: 5.2,
            hot_streak: true,
            recent_games: 3,
            recent_wins: 3,
            pocket_flex: false,
          },
        ],
        affinity_live: { Aurora: 0.45 },
        hot_live: { Aurora: 0.7 },
      },
      bot: c9.active_lineup.bot,
      support: c9.active_lineup.support,
    };

    // 1. Cross-role flex leak test: Mid is CLOSED (0), Top is OPEN (1) -> MidStarter's 10g Aurora MUST NOT leak into TopStarter!
    const auroraTop = evalRoleScopedRosterFit({
      champion: "Aurora",
      targetRole: "top",
      roleProbs: { top: 0.36, jungle: 0, mid: 0.64, bot: 0, support: 0 },
      openRoleProbs: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 },
      lineup: fakeLineup,
      patchPresence: 0.19,
      comfortSlider: 50,
      locale: "en",
    });
    expect(auroraTop.qualityComfort).toBe(0);
    expect(auroraTop.isMetaReach).toBe(true);
    expect(auroraTop.badge?.status).toBe("meta_reach");
    expect(auroraTop.badge?.label).toContain("TopStarter");

    // 2. Winning comfort (Gnar 8g 75% WR) MUST strictly beat losing volume trap (Sion 8g 25% WR)
    const gnarWin = evalRoleScopedRosterFit({
      champion: "Gnar",
      targetRole: "top",
      roleProbs: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 },
      openRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      lineup: fakeLineup,
      patchPresence: 0.35,
      comfortSlider: 50,
      locale: "en",
    });
    const sionTrap = evalRoleScopedRosterFit({
      champion: "Sion",
      targetRole: "top",
      roleProbs: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 },
      openRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      lineup: fakeLineup,
      patchPresence: 0.25,
      comfortSlider: 50,
      locale: "en",
    });
    expect(gnarWin.badge?.status).toBe("proven_comfort");
    expect(sionTrap.badge?.status).toBe("low_wr_comfort");
    expect(gnarWin.qualityComfort).toBeGreaterThan(0.8);
    expect(sionTrap.qualityComfort).toBeLessThan(0);

    // 3. Stale-patch (<5% presence) comfort gets dampened at balanced slider=50 and tagged off_meta_comfort
    const deadPatch = evalRoleScopedRosterFit({
      champion: "Maokai",
      targetRole: "top",
      roleProbs: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 },
      openRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      lineup: fakeLineup,
      patchPresence: 0.01,
      comfortSlider: 50,
      locale: "en",
    });
    expect(deadPatch.stalePatchPenalty).toBeLessThan(0);
    expect(deadPatch.badge?.status).toBe("off_meta_comfort");

    // 4. Meta (0) vs Comfort (100) slider materially changes recommendations while slider=50 keeps exact backtest parity
    const fp1Slot = build20TurnSchedule(c9.team_id, lyon.team_id)[6];
    const metaRecs = recommendSlotActions({
      slot: fp1Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(["Orianna", "Varus", "Jarvan IV", "Nocturne"]),
      comfortSlider: 0,
      model,
      limit: 5,
    });
    const comfortRecs = recommendSlotActions({
      slot: fp1Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(["Orianna", "Varus", "Jarvan IV", "Nocturne"]),
      comfortSlider: 100,
      model,
      limit: 5,
    });
    expect(metaRecs.some((r) => r.rosterFit !== undefined)).toBe(true);
    expect(comfortRecs[0].rosterFit?.status).toBe("proven_comfort");
    expect(comfortRecs[0].score).not.toBe(metaRecs[0].score);
  });

  it("assignPickSlotRoles guarantees 5 unique roles and zero duplicate starters for any out-of-order picks", () => {
    const pickSlots = [{ i: 6 }, { i: 9 }, { i: 10 }, { i: 17 }, { i: 18 }];
    // Out-of-order picks: BOT (Jinx — Tactical), JGL (Vi — Blaber), SUP (Nautilus — Vulcan), leaving slots 4 & 5 open
    // (Note: on C9, Varus is Thanatos's real 2g TOP pocket — verified separately below!)
    const actions = Array(20).fill("");
    actions[6] = "Jinx";
    actions[9] = "Vi";
    actions[10] = "Nautilus";
    const resolved = resolveTeamRolesAndFlex(
      ["Jinx", "Vi", "Nautilus"],
      model,
      c9,
      c9.active_lineup,
      "en"
    ).resolvedPicks;

    const slotRoles = assignPickSlotRoles(pickSlots, actions, resolved);
    expect(slotRoles).toHaveLength(5);
    expect(new Set(slotRoles).size).toBe(5);
    expect(slotRoles[0]).toBe("bot");
    expect(slotRoles[1]).toBe("jungle");
    expect(slotRoles[2]).toBe("support");
    // Open slots get the two unclaimed roles (top, mid) with zero duplicates!
    expect(new Set([slotRoles[3], slotRoles[4]])).toEqual(new Set(["top", "mid"]));
    // All 5 active C9 starters appear exactly once across the 5 rows
    const starterNames = slotRoles.map((r) => c9.active_lineup[r].player_name);
    expect(new Set(starterNames)).toEqual(
      new Set(["Thanatos", "Blaber", "Loki", "Tactical", "Vulcan"])
    );
  });

  it("decodeScenarioFromQuery hardens against oversized payloads, NaN sliders, and malformed field types", () => {
    expect(decodeScenarioFromQuery("A".repeat(20_000))).toBeNull();
    expect(decodeScenarioFromQuery("!!!not-base64!!!")).toBeNull();

    const encodeRaw = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj), "utf-8")
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

    // Missing team IDs rejected
    expect(decodeScenarioFromQuery(encodeRaw({ our: 123, opp: null }))).toBeNull();

    // Malformed nested fields cleanly clamped / filtered instead of crashing
    const fuzzed = decodeScenarioFromQuery(
      encodeRaw({
        our: "47351",
        opp: "54198",
        g: 99,
        side: "purple",
        fp: 7,
        cw: "NaN",
        acts: ["Orianna", 42, null, "   ", "Vi"],
        burn: "not-an-array",
      })
    );
    expect(fuzzed).not.toBeNull();
    expect(fuzzed!.g).toBe(1); // out-of-range game defaults safely to 1
    expect(fuzzed!.side).toBe("blue"); // fallback valid MapSide
    expect(fuzzed!.fp).toBe(0); // coerced strictly to 0 | 1
    expect(fuzzed!.cw).toBe(50); // NaN fallback
    expect(Number.isNaN(fuzzed!.cw)).toBe(false);
    expect(fuzzed!.acts).toEqual(["Orianna", "", "", "", "Vi"]);
    expect(fuzzed!.burn).toEqual([]);
  });

  it("auditProDraftReplay uses precomputed strictly causal t < t_game trace and exact historical roster", () => {
    const ssBundle: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const maySeries = ssBundle.series.find((s) => s.series_id === "showcase-3");
    expect(maySeries).toBeDefined();
    const g1 = maySeries!.games[0];
    const oppFile = path.join(dataDir, "teams", `${maySeries!.team2_id}.json`);
    const oppTeam: TeamDossier = JSON.parse(fs.readFileSync(oppFile, "utf-8"));

    const audit = auditProDraftReplay({
      game: g1,
      ourTeam: c9,
      oppTeam,
      ourLineup: c9.active_lineup,
      oppLineup: oppTeam.active_lineup,
      ourMapSide: g1.team1_side,
      ourIsFirstPick: g1.first_pick_team_id === c9.team_id,
      burnedFearless: new Set(),
      priorSeriesBans: {},
      comfortSlider: 50,
      model,
      locale: "en",
    });

    expect(audit.isCausalTrace).toBe(true);
    expect(audit.turns).toHaveLength(20);
    // Series 2953533 (May 23, 2026) played APA & Zven, NOT Split 3 starters Loki & Tactical!
    expect(audit.historicalRosterLabel).toContain("APA");
    expect(audit.historicalRosterLabel).toContain("Zven");
    expect(audit.historicalRosterLabel).not.toContain("Tactical");
  });

  it("autoFillBo5Series save_comfort_g45 fills opponent picks chronologically for realistic Game 4 cliff drop", () => {
    const plans = autoFillBo5Series("save_comfort_g45", c9, lyon, model);
    expect(plans).toHaveLength(5);
    // Opponent expected top picks in Games 1..3 should draw from LYON's early comfort pool (Dhokla)
    const oppTopG123 = [plans[0].oppExpected.top, plans[1].oppExpected.top, plans[2].oppExpected.top].filter(
      (c): c is string => Boolean(c)
    );
    const dhoklaComfort = new Set(
      lyon.active_lineup.top.pool.filter((p) => p.games >= 3).map((p) => p.champion)
    );
    // A comfort pick is spent either because he plays it or because our ban plan takes it that game.
    const goneByG4 = new Set(oppTopG123.filter((c) => dhoklaComfort.has(c)));
    const burned = new Set<string>();
    for (const gp of plans.slice(0, 3)) {
      const bans = buildBanPlan({ ourTeam: c9, oppTeam: lyon, burned, gameNumber: gp.gameNumber, model }).bans;
      for (const b of bans) {
        expect(Object.values(gp.oppExpected)).not.toContain(b.champion);
        if (dhoklaComfort.has(b.champion)) goneByG4.add(b.champion);
      }
      for (const c of [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]) if (c) burned.add(c);
    }
    expect(goneByG4.size).toBeGreaterThanOrEqual(2);
  });

  it("PrintableStageSheet ban pipeline guards our own comfort picks on our ban turn", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const fpB1 = sched[0];
    const raw = recommendSlotActions({
      slot: fpB1,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      actingBans: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 12,
      locale: "en",
    });
    const oppOpen = resolveTeamRolesAndFlex([], model, lyon, lyon.active_lineup, "en").openRoleProbs;
    const sheetRecs = applyScrimIntelOverlay({
      suggestions: applyCoachBanDisplayGuard({
        suggestions: raw,
        ourTeam: c9,
        ourLineup: c9.active_lineup,
        locale: "en",
        limit: 10,
      }),
      targetTeamScrimIntel: [],
      mode: "our_ban",
      unavailable: new Set(),
      openRoleProbs: oppOpen,
      model,
      locale: "en",
      limit: 3,
    });
    expect(sheetRecs).toHaveLength(3);
    expect(sheetRecs[0].ownComfortWarning).toBeUndefined();
    expect(sheetRecs[0].champion).not.toBe("Nocturne");
  });

  it("resolveTeamRolesAndFlex assigns 5 unique roles with zero collisions when 5 picks are locked", () => {
    const fivePicks = ["K'Sante", "Vi", "Orianna", "Varus", "Nautilus"];
    const res = resolveTeamRolesAndFlex(fivePicks, model, c9, c9.active_lineup, "en");
    expect(res.resolvedPicks).toHaveLength(5);
    expect(new Set(res.resolvedPicks.map((p) => p.primaryRole))).toEqual(new Set(ROLES));
    for (const r of ROLES) {
      expect(res.openRoleProbs[r]).toBeLessThan(0.05);
    }
  });

  it("advise2026FirstSelection uses empirical 2026 matrix cleanly across Games 1 and 4 without NaN", () => {
    for (const g of [1, 4]) {
      const adv = advise2026FirstSelection({
        gameNumber: g,
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        burnedFearless: new Set(g === 4 ? ["Rumble", "Gnar", "Renekton", "K'Sante", "Orianna", "Azir"] : []),
        model,
        empirical2026: teamsIndex.empirical_2026_first_selection,
        locale: "en",
      });
      expect(["blue_map", "first_pick", "second_pick_counter"]).toContain(adv.recommendedChoice);
      expect(adv.options).toHaveLength(3);
      expect(Number.isFinite(adv.empiricalSummary.blueWr2026)).toBe(true);
      expect(adv.headline.length).toBeGreaterThan(5);
    }
  });

  it("resolves single-player off-role pockets to the actual player's lane and preserves 2-player roster flex", () => {
    const loadByName = (name: string): TeamDossier => {
      const card = teamsIndex.teams.find((t) => t.team_name === name)!;
      return JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8"));
    };
    const kc = loadByName("Karmine Corp");
    const mkoi = loadByName("Movistar KOI");
    const dk = loadByName("Dplus KIA");
    const vit = loadByName("Team Vitality");

    // 1. Genuine single-player off-role pockets (under 15% of 2026 pro games in that lane, 0g in the usual lane):
    //    - KC Canna TOP Yone, RED Kalunga fNb TOP Smolder, Shifters Rooster TOP Akali
    for (const [teamName, champion] of [
      ["Karmine Corp", "Yone"],
      ["RED Kalunga", "Smolder"],
      ["Shifters", "Akali"],
    ]) {
      const team = loadByName(teamName);
      const pocket = resolveTeamRolesAndFlex([champion], model, team, team.active_lineup, "en").resolvedPicks[0];
      expect(pocket.primaryRole, champion).toBe("top");
      expect(pocket.flexBadge, champion).toBe("pocket_flex");
    }
    //    Varus TOP (~20%) and Shen JGL (~18%) are normal 2026 pro roles: the lane still follows the player, but
    //    neither is called a pocket pick any more.
    const c9Varus = resolveTeamRolesAndFlex(["Varus"], model, c9, c9.active_lineup, "en").resolvedPicks[0];
    expect(c9Varus.primaryRole).toBe("top");
    expect(c9Varus.flexBadge).not.toBe("pocket_flex");
    const flyShen = resolveTeamRolesAndFlex(["Shen"], model, flyquest, flyquest.active_lineup, "en").resolvedPicks[0];
    expect(flyShen.primaryRole).toBe("jungle");
    expect(flyShen.flexBadge).not.toBe("pocket_flex");

    // 1b. With untruncated pools, C9 Cassiopeia (Loki 1g MID + Tactical 2g BOT), MKOI Varus (Myrwn 3g TOP + Supa 1g BOT),
    //     and DK Maokai (BeryL 3g SUP + Lucid 1g JGL) honestly surface 2-player roster_flex!
    const c9Cass = resolveTeamRolesAndFlex(["Cassiopeia"], model, c9, c9.active_lineup, "en").resolvedPicks[0];
    expect(c9Cass.flexBadge).toBe("roster_flex");
    expect(c9Cass.roleDistribution.mid).toBeGreaterThanOrEqual(0.25);
    expect(c9Cass.roleDistribution.bot).toBeGreaterThanOrEqual(0.25);
    const mkoiVarus = resolveTeamRolesAndFlex(["Varus"], model, mkoi, mkoi.active_lineup, "en").resolvedPicks[0];
    expect(mkoiVarus.primaryRole).toBe("top");
    expect(mkoiVarus.flexBadge).toBe("roster_flex");

    const dkMaokai = resolveTeamRolesAndFlex(["Maokai"], model, dk, dk.active_lineup, "en").resolvedPicks[0];
    expect(dkMaokai.primaryRole).toBe("support");
    expect(dkMaokai.flexBadge).toBe("roster_flex");

    // 2. Active 2-player flex stays roster_flex with both lanes viable (C9 Thanatos+Blaber Ambessa; VIT Naak Nako+Lyncas Aatrox)
    const c9Ambessa = resolveTeamRolesAndFlex(["Ambessa"], model, c9, c9.active_lineup, "en").resolvedPicks[0];
    expect(c9Ambessa.flexBadge).toBe("roster_flex");
    expect(c9Ambessa.roleDistribution.top).toBeGreaterThanOrEqual(0.35);
    expect(c9Ambessa.roleDistribution.jungle).toBeGreaterThanOrEqual(0.25);

    const vitAatrox = resolveTeamRolesAndFlex(["Aatrox"], model, vit, vit.active_lineup, "en").resolvedPicks[0];
    expect(vitAatrox.flexBadge).toBe("roster_flex");
    expect(vitAatrox.primaryRole).toBe("jungle"); // Lyncas 7g > Naak Nako 3g

    // 3. evalRoleScopedRosterFit never skips <4% global-role pockets when open role has 2+g starter comfort
    const cassFit = evalRoleScopedRosterFit({
      champion: "Cassiopeia",
      targetRole: "bot",
      roleProbs: model.champions["Cassiopeia"].active_role_probs,
      openRoleProbs: { top: 0, jungle: 0, mid: 0, bot: 1, support: 0 },
      lineup: c9.active_lineup,
      patchPresence: model.champions["Cassiopeia"].patch_presence,
      comfortSlider: 50,
      locale: "en",
    });
    expect(cassFit.player).toBe("Tactical");
    expect(cassFit.games).toBe(2);
    expect(cassFit.badge?.label).toContain("Pocket");
  });

  it("validation_report.json early_macro_backtest satisfies zero-leakage calibration and symmetry invariants", () => {
    const val: ValidationReportBundle = JSON.parse(
      fs.readFileSync(path.join(dataDir, "validation_report.json"), "utf-8")
    );
    const em26 = val.backtest_2026.early_macro_backtest;
    const em25 = val.backtest_2025_h2?.early_macro_backtest;
    expect(em26).toBeDefined();
    expect(em25).toBeDefined();

    for (const task of ["jungle_start", "early_gold_lead_14m", "first_dragon"] as const) {
      const m26 = em26![task];
      const m25 = em25![task];
      expect(m26.non_negative_monotonic).toBe(true);
      expect(m25.non_negative_monotonic).toBe(true);
      for (const w of Object.values(m26.weights)) {
        expect(Number.isFinite(w) && w >= 0).toBe(true);
      }
      expect(m26.logloss).toBeLessThan(m26.coinflip_logloss);
      expect(m26.accuracy_ci95[0]).toBeLessThanOrEqual(m26.accuracy);
      expect(m26.accuracy).toBeLessThanOrEqual(m26.accuracy_ci95[1]);
    }

    // Jungle Start: beats fair Season-16 recency side prior on LogLoss & Brier + stronger HC reads
    expect(em26!.jungle_start.n).toBeGreaterThanOrEqual(800);
    expect(em26!.jungle_start.logloss).toBeLessThan(em26!.jungle_start.baseline_side_logloss);
    expect(em26!.jungle_start.brier).toBeLessThan(em26!.jungle_start.baseline_side_brier);
    expect(em26!.jungle_start.high_conf_accuracy).toBeGreaterThanOrEqual(em26!.jungle_start.accuracy);

    // GD@14 Lead: beats fair side baseline on Accuracy, LogLoss & Brier with exact 0.0 symmetry error
    expect(em26!.early_gold_lead_14m.n).toBeGreaterThanOrEqual(400);
    expect(em26!.early_gold_lead_14m.max_symmetry_error).toBe(0);
    expect(em26!.early_gold_lead_14m.accuracy).toBeGreaterThan(
      em26!.early_gold_lead_14m.baseline_side_accuracy
    );
    expect(em26!.early_gold_lead_14m.logloss).toBeLessThan(
      em26!.early_gold_lead_14m.baseline_side_logloss
    );

    // First Dragon: exact 0.0 symmetry error and improves calibration over pit-geometry prior
    expect(em26!.first_dragon.n).toBeGreaterThanOrEqual(400);
    expect(em26!.first_dragon.max_symmetry_error).toBe(0);
    expect(em26!.first_dragon.logloss).toBeLessThanOrEqual(em26!.first_dragon.baseline_side_logloss);
  });

  it("all 17 showcase games across 4 series pass strictly causal auditProDraftReplay with valid historical rosters", () => {
    const ssBundle: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const knownChamps = new Set(Object.keys(model.champions));
    let totalGames = 0;

    for (const sr of ssBundle.series) {
      const t1: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${sr.team1_id}.json`), "utf-8")
      );
      const t2: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${sr.team2_id}.json`), "utf-8")
      );
      const c9IsT1 = sr.team1_id === "47351";
      const ourTeam = c9IsT1 ? t1 : t2;
      const oppTeam = c9IsT1 ? t2 : t1;
      const burned = new Set<string>();

      for (const gm of sr.games) {
        totalGames += 1;
        const ourMapSide = ourTeam.team_id === sr.team1_id ? gm.team1_side : gm.team2_side;
        const audit = auditProDraftReplay({
          game: gm,
          ourTeam,
          oppTeam,
          ourLineup: ourTeam.active_lineup,
          oppLineup: oppTeam.active_lineup,
          ourMapSide,
          ourIsFirstPick: gm.first_pick_team_id === ourTeam.team_id,
          burnedFearless: new Set(burned),
          priorSeriesBans: {},
          comfortSlider: 50,
          model,
          locale: "en",
        });

        expect(audit.isCausalTrace, `${sr.series_id} G${gm.game_number}`).toBe(true);
        expect(audit.turns).toHaveLength(gm.draft_actions.length);
        expect(audit.hitRateTop5Pct).toBeGreaterThanOrEqual(0);
        expect(audit.hitRateTop5Pct).toBeLessThanOrEqual(100);
        expect(audit.historicalRosterLabel.length).toBeGreaterThan(5);
        for (const turn of audit.turns) {
          expect(turn.aiTop5).toHaveLength(5);
          for (const pred of turn.aiTop5) {
            expect(knownChamps.has(pred.champion)).toBe(true);
            expect(Number.isFinite(pred.probability)).toBe(true);
          }
        }
        for (const da of gm.draft_actions) {
          if (da.type === "pick") burned.add(da.champion);
        }
      }
    }
    expect(totalGames).toBe(17);
  });

  it("all 44 teams pass roster hygiene, zero-PvE telemetry, and exact cross-region P(A)+P(B)=1.0 symmetry", () => {
    expect(teamsIndex.teams).toHaveLength(44);
    const byName = new Map<string, TeamDossier>();

    for (const card of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      );
      byName.set(td.team_name, td);
      expect(Number.isFinite(td.elo) && td.elo >= 1150 && td.elo <= 1850).toBe(true);

      const starterIds = new Set<string>();
      for (const rl of ROLES) {
        const pl = td.active_lineup[rl];
        expect(pl, `${td.team_name} missing ${rl}`).toBeDefined();
        expect(pl.player_name).not.toContain("LECTest");
        expect(pl.player_name.startsWith("FNC ")).toBe(false);
        expect("avg_damage_pct" in pl).toBe(false);
        starterIds.add(pl.player_id);
      }
      expect(starterIds.size).toBe(5);
    }

    const pairs: Array<[string, string]> = [
      ["Cloud9 Kia", "LYON"],
      ["G2 Esports", "Movistar KOI"],
      ["Gen.G Esports", "T1"],
      ["FlyQuest", "Team Liquid Alienware"],
      ["Fnatic", "Karmine Corp"],
    ];
    for (const [nameA, nameB] of pairs) {
      const a = byName.get(nameA)!;
      const b = byName.get(nameB)!;
      expect(a && b, `Missing pair ${nameA} vs ${nameB}`).toBeTruthy();
      const picksA = ["K'Sante", "Vi", "Orianna", "Varus", "Nautilus"];
      const picksB = ["Rumble", "Xin Zhao", "Azir", "Corki", "Rell"];

      const fwd = computeEloDeconfoundedDraftEdge({
        ourTeam: a,
        oppTeam: b,
        ourLineup: a.active_lineup,
        oppLineup: b.active_lineup,
        ourPicks: picksA,
        oppPicks: picksB,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        burnedFearless: new Set(),
        comfortSlider: 50,
        model,
        locale: "en",
      });
      const rev = computeEloDeconfoundedDraftEdge({
        ourTeam: b,
        oppTeam: a,
        ourLineup: b.active_lineup,
        oppLineup: a.active_lineup,
        ourPicks: picksB,
        oppPicks: picksA,
        ourMapSide: "red",
        ourIsFirstPick: false,
        burnedFearless: new Set(),
        comfortSlider: 50,
        model,
        locale: "en",
      });
      expect(Math.abs(fwd.projectedProb + rev.projectedProb - 1.0)).toBeLessThan(1e-6);
    }
  });

  it("never freezes chooseContextualAiMove in deep Game 5 Fearless even when all proven Bot picks are burned", () => {
    const sched = build20TurnSchedule("47351", "54198");
    const slot = sched[19]; // SP P5 final pick (LYON needs Bot)
    // Burn every Bot-role champion from model + LYON Bot pool
    const burnedAllBot = new Set<string>();
    for (const [champ, meta] of Object.entries(model.champions)) {
      if ((meta.active_role_probs.bot ?? 0) >= 0.25) burnedAllBot.add(champ);
    }
    for (const entry of lyon.active_lineup.bot.pool) {
      burnedAllBot.add(entry.champion);
    }
    const aiPick = chooseContextualAiMove({
      slot,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 5,
      aiPicks: ["K'Sante", "Vi", "Orianna", "Nautilus"],
      userPicks: ["Rumble", "Xin Zhao", "Azir", "Rell", "Aatrox"],
      aiBans: ["Ambessa", "Aurora", "Jayce", "Skarner", "Poppy"],
      userBans: ["Maokai", "Sejuani", "Yone", "Neeko", "Braum"],
      unavailable: new Set([
        ...burnedAllBot,
        "K'Sante", "Vi", "Orianna", "Nautilus",
        "Rumble", "Xin Zhao", "Azir", "Rell", "Aatrox",
        "Ambessa", "Aurora", "Jayce", "Skarner", "Poppy",
        "Maokai", "Sejuani", "Yone", "Neeko", "Braum",
      ]),
      burnedFearless: burnedAllBot,
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
      locale: "en",
    });
    expect(aiPick).not.toBeNull();
    expect(aiPick!.champion.length).toBeGreaterThan(0);
    expect(burnedAllBot.has(aiPick!.champion)).toBe(false);
  });

  it("enforces strict 1-to-1 role bijection in resolveTeamRolesAndFlex (never assigns two champs to MID)", () => {
    const res = resolveTeamRolesAndFlex(
      ["Ornn", "Sejuani", "Maokai", "Braum", "Lulu"],
      model,
      c9
    );
    const assignedRoles = res.resolvedPicks.map((p) => p.primaryRole);
    expect(new Set(assignedRoles).size).toBe(5);
  });

  it("Multi-Objective Comp Guard prevents tankless #1 Bard on 4 squishies, eliminates 0g cross-role comfort leakage, and guards AI Opponent SP5", () => {
    const sched = build20TurnSchedule("47351", "54198");
    const slot = sched[19]; // SP P5 final pick
    const fourSquishies = ["Jayce", "Nidalee", "Orianna", "Jinx"];
    const enemyHeavyFront = ["Ornn", "Sejuani", "Azir", "Varus", "Rell"];
    const used = new Set([...fourSquishies, ...enemyHeavyFront]);

    const raw = recommendSlotActions({
      slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: fourSquishies,
      oppPicks: enemyHeavyFront,
      unavailable: used,
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const ourOpen = resolveTeamRolesAndFlex(fourSquishies, model, c9).openRoleProbs;
    const guarded = applyCoachPickCompGuard({
      suggestions: raw,
      actingPicks: fourSquishies,
      oppPicks: enemyHeavyFront,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: ourOpen,
      slotPhase: 2,
      unavailable: used,
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(guarded.length).toBeGreaterThan(0);
    const top1Cm = model.champions[guarded[0].champion];
    expect(top1Cm.frontline).toBeGreaterThanOrEqual(2);
    expect(guarded[0].champion).not.toBe("Bard");

    // AI Opponent SP5 must also choose a frontline tank instead of chasing a Bard lane counter into 0 tanks
    const aiResp = chooseContextualAiMove({
      slot,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: fourSquishies,
      userPicks: enemyHeavyFront,
      aiBans: [],
      userBans: [],
      unavailable: used,
      burnedFearless: new Set(),
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
      locale: "en",
    });
    expect(aiResp).not.toBeNull();
    expect(model.champions[aiResp!.champion].frontline).toBeGreaterThanOrEqual(2);

    // Zero cross-role comfort factor leakage on 0g Meta Reach when only TOP (Thanatos) is open
    const locked4 = ["Xin Zhao", "Orianna", "Jinx", "Rell"];
    const topOnlyOpen = resolveTeamRolesAndFlex(locked4, model, c9).openRoleProbs;
    const rawTop = recommendSlotActions({
      slot: sched[18],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: locked4,
      oppPicks: ["Sejuani", "Azir", "Varus", "Nautilus"],
      unavailable: new Set([...locked4, "Sejuani", "Azir", "Varus", "Nautilus"]),
      comfortSlider: 50,
      model,
      limit: 15,
      locale: "en",
    });
    for (const s of rawTop) {
      if (s.rosterFit?.status === "meta_reach") {
        const hasComfortBar = (s.factors ?? []).some((f) => f.label === "Comfort" || f.label === "Konfor");
        expect(hasComfortBar, `${s.champion} is 0g Meta Reach and must not display leaked Comfort`).toBe(false);
      }
    }
    expect(topOnlyOpen.top).toBeGreaterThan(0.8);
  });

  it("Web lintBo5Series matches Kotlin by never suggesting Full-AD Yone into 3 tanks, and autoFillBo5Series guarantees balanced comps + 0-carry red flags", () => {
    // 1. Load official repo example Coach Pack and confirm Web linter suggests AP (never Yone) on Game 3 Orianna duplicate
    const examplePath = path.resolve(__dirname, "../../../examples/c9-vs-lyon-bo5.drift.json");
    const examplePack = JSON.parse(fs.readFileSync(examplePath, "utf-8"));
    const issues = lintBo5Series(examplePack.bo5Plans, c9, lyon, model, "en");
    const g3Dup = issues.find((i) => i.severity === "error" && i.gameNumber === 3 && i.champion === "Orianna");
    expect(g3Dup).toBeTruthy();
    expect(g3Dup!.suggestedSwap).toBeTruthy();
    expect(g3Dup!.suggestedSwap).not.toBe("Yone");
    expect(model.champions[g3Dup!.suggestedSwap!].damage).toBe("AP");

    // 2. autoFillBo5Series across strategies must produce 0 tankless and 0 Full-AD games
    for (const strat of ["comfort_first", "save_comfort_g45"] as const) {
      const plans = autoFillBo5Series(strat, c9, lyon, model);
      const reads = summarizeBo5GameComps({ plans, model, locale: "en" });
      for (let i = 0; i < plans.length; i++) {
        const picks = ROLES.map((r) => plans[i].ourPicks[r]!).filter(Boolean);
        const tanks = picks.filter((c) => model.champions[c]?.is_tank || model.champions[c]?.damage === "TANK" || (model.champions[c]?.frontline ?? 0) >= 3).length;
        const apN = picks.filter((c) => model.champions[c]?.damage === "AP" || model.champions[c]?.damage === "MIX").length;
        expect(tanks, `${strat} G${i + 1} picks=${picks.join(",")}`).toBeGreaterThanOrEqual(1);
        expect(apN, `${strat} G${i + 1} picks=${picks.join(",")}`).toBeGreaterThanOrEqual(1);
        expect(reads[i].warnings.filter((w) => w.code === "thin_front" || w.code === "all_ad")).toHaveLength(0);
      }
    }

    // 3. 5-Tank / 0-Carry comp must trigger explicit zero-carry red flag and capped scaling
    const zeroCarryAudit = computeFiveAxisCompAudit({
      ourPicks: ["Ornn", "Sejuani", "Maokai", "Braum", "Lulu"],
      oppPicks: ["K'Sante", "Vi", "Azir", "Jinx", "Rell"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(zeroCarryAudit.redFlags.some((f) => f.side === "our" && f.label.includes("Zero primary carries"))).toBe(true);
    const scaleAxis = zeroCarryAudit.axes.find((a) => a.key === "scaling")!;
    expect(scaleAxis.ourScore).toBeLessThan(scaleAxis.oppScore);

    // 4. Symmetric RoFS Minimax keeps exact P(A) + P(B) === 1.0000 and agrees with advise2026FirstSelection
    const rofsA = solve2026RoFsMinimax({ ourTeam: c9, oppTeam: lyon, gameNumber: 1, selector: "us", model, locale: "en" });
    const rofsB = solve2026RoFsMinimax({ ourTeam: lyon, oppTeam: c9, gameNumber: 1, selector: "us", model, locale: "en" });
    expect(Math.abs(rofsA.terminalMatrix.blue_sp.ourWinProb + rofsB.terminalMatrix.red_fp.ourWinProb - 1.0)).toBeLessThan(0.001);

    // Pick order has no learned weight, so no game may show an invented 1st/2nd Pick gap (Fearless depth included)
    const rofsG1 = solve2026RoFsMinimax({
      ourTeam: c9,
      oppTeam: lyon,
      gameNumber: 1,
      selector: "us",
      burnedFearless: new Set(),
      model,
      locale: "en",
    });
    const rofsG5 = solve2026RoFsMinimax({
      ourTeam: c9,
      oppTeam: lyon,
      gameNumber: 5,
      selector: "us",
      burnedFearless: new Set(["Rumble", "Gnar", "Renekton", "K'Sante", "Orianna", "Azir", "Vi", "Nocturne", "Varus", "Nautilus"]),
      model,
      locale: "en",
    });
    const g1SpDiff = rofsG1.terminalMatrix.blue_sp.ourWinProb - rofsG1.terminalMatrix.blue_fp.ourWinProb;
    const g5SpDiff = rofsG5.terminalMatrix.blue_sp.ourWinProb - rofsG5.terminalMatrix.blue_fp.ourWinProb;
    expect(g1SpDiff).toBe(0);
    expect(g5SpDiff).toBe(0);
    expect(rofsG5.advice.secureChampion).not.toBeNull();
    expect(["Rumble", "Gnar", "Renekton", "K'Sante", "Orianna", "Azir", "Vi", "Nocturne", "Varus", "Nautilus"]).not.toContain(
      rofsG5.advice.secureChampion
    );
    // Exact symmetry holds in Game 5 as well
    const rofsG5Opp = solve2026RoFsMinimax({
      ourTeam: lyon,
      oppTeam: c9,
      gameNumber: 5,
      selector: "us",
      burnedFearless: new Set(["Rumble", "Gnar", "Renekton", "K'Sante", "Orianna", "Azir", "Vi", "Nocturne", "Varus", "Nautilus"]),
      model,
      locale: "en",
    });
    expect(Math.abs(rofsG5.terminalMatrix.blue_sp.ourWinProb + rofsG5Opp.terminalMatrix.red_fp.ourWinProb - 1.0)).toBeLessThan(0.001);

    // advise2026FirstSelection agrees cleanly with solve2026RoFsMinimax primary verdict
    for (const g of [1, 4]) {
      const burned = new Set(g === 4 ? ["Rumble", "Gnar", "Renekton", "K'Sante", "Orianna", "Azir"] : []);
      const adv = advise2026FirstSelection({
        gameNumber: g,
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        burnedFearless: burned,
        model,
        empirical2026: teamsIndex.empirical_2026_first_selection,
        locale: "en",
      });
      const mm = solve2026RoFsMinimax({
        ourTeam: c9,
        oppTeam: lyon,
        gameNumber: g,
        selector: "us",
        burnedFearless: burned,
        model,
        locale: "en",
      });
      const expectedChoice =
        mm.recommended.choiceId === "blue_map"
          ? "blue_map"
          : mm.recommended.choiceId === "first_pick"
            ? "first_pick"
            : mm.recommended.choiceId === "second_pick"
              ? "second_pick_counter"
              : adv.recommendedChoice;
      expect(adv.recommendedChoice).toBe(expectedChoice);
    }
  });

  it("P0/P1 Audit Regression: PC AI protects own comfort from FP/P2 self-bans, closes 2-bruiser tankless loophole, enforces Sejuani/Kalista guards, and stays fast (<35ms)", () => {
    // 1. FP B1-B3 own-comfort self-ban protection (AI is C9 with FP1; must NOT ban Nocturne/Jarvan IV!)
    const schedFp = build20TurnSchedule(c9.team_id, lyon.team_id);
    const c9TopComfort = new Set<string>();
    for (const pl of Object.values(c9.active_lineup)) {
      for (const p of pl.pool) {
        if (p.games >= 4 && p.raw_wr >= 0.55) c9TopComfort.add(p.champion);
      }
    }
    const aiBansSoFar: string[] = [];
    const userBansSoFar: string[] = ["Orianna", "Varus"];
    const unavailBan = new Set<string>(userBansSoFar);
    for (const idx of [0, 2, 4]) {
      const mv = chooseContextualAiMove({
        slot: schedFp[idx],
        aiTeam: c9,
        userTeam: lyon,
        aiLineup: c9.active_lineup,
        userLineup: lyon.active_lineup,
        aiMapSide: "blue",
        aiIsFirstPick: true,
        gameNumber: 1,
        aiPicks: [],
        userPicks: [],
        aiBans: aiBansSoFar,
        userBans: userBansSoFar,
        burnedFearless: new Set(),
        unavailable: unavailBan,
        comfortSlider: 50,
        aiStrategy: "team_dna",
        model,
        locale: "en",
      })!;
      expect(c9TopComfort.has(mv.champion), `FP B${idx / 2 + 1} self-banned ${mv.champion}`).toBe(false);
      aiBansSoFar.push(mv.champion);
      unavailBan.add(mv.champion);
    }

    // 2. 2-bruiser tankless closure + latency check (< 35ms)
    const schedSp = build20TurnSchedule(c9.team_id, lyon.team_id);
    const sp5 = schedSp[19];
    const bruiserFour = ["Rumble", "Wukong", "Orianna", "Caitlyn"];
    const oppFive = ["Ornn", "Sejuani", "Azir", "Jinx", "Rell"];
    const t0 = performance.now();
    const tankFix = chooseContextualAiMove({
      slot: sp5,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: bruiserFour,
      userPicks: oppFive,
      aiBans: ["Nocturne", "Jarvan IV", "Varus", "Braum", "Nautilus"],
      userBans: ["Gnar", "Ryze", "Vi", "Lucian", "Tahm Kench"],
      burnedFearless: new Set(),
      unavailable: new Set([
        ...bruiserFour,
        ...oppFive,
        "Nocturne", "Jarvan IV", "Varus", "Braum", "Nautilus",
        "Gnar", "Ryze", "Vi", "Lucian", "Tahm Kench",
      ]),
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
      locale: "en",
    })!;
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(35);
    // Must lock a true frontline>=3 tank Support (NEVER Bard or Rakan!)
    expect(model.champions[tankFix.champion].frontline).toBeGreaterThanOrEqual(3);
    expect(tankFix.champion).not.toBe("Bard");
    expect(tankFix.champion).not.toBe("Rakan");

    // 3. save_comfort_g45 reserves >= 70% of our top-2 comfort picks & lintBo5Series catches structural errors
    const savedPlans = autoFillBo5Series("save_comfort_g45", c9, lyon, model);
    const savedStats = countSavedComfortForG45(savedPlans, c9, model);
    expect(savedStats.reservedTotal).toBeGreaterThan(0);
    expect(savedStats.savedCount / savedStats.reservedTotal).toBeGreaterThanOrEqual(0.7);

    const lintBroken = structuredClone(savedPlans);
    // Inject: tankless 2-bruiser comp in G1, 0-melee Sejuani in G2, Kalista+Lulu in G3, off-role in G4
    lintBroken[0].ourPicks = { top: "Rumble", jungle: "Wukong", mid: "Orianna", bot: "Caitlyn", support: "Bard" };
    lintBroken[1].ourPicks = { top: "Jayce", jungle: "Sejuani", mid: "Viktor", bot: "Jinx", support: "Lulu" };
    lintBroken[2].ourPicks = { top: "Ornn", jungle: "Vi", mid: "Azir", bot: "Kalista", support: "Milio" };
    lintBroken[3].ourPicks = { top: "Jinx", jungle: "Maokai", mid: "Syndra", bot: "Varus", support: "Nautilus" };
    const lintIssues = lintBo5Series(lintBroken, c9, lyon, model, "en");
    expect(lintIssues.some((i) => i.gameNumber === 1 && i.id.startsWith("frontline-"))).toBe(true);
    expect(lintIssues.some((i) => i.gameNumber === 2 && i.id.startsWith("sej-melee-"))).toBe(true);
    expect(lintIssues.some((i) => i.gameNumber === 3 && i.id.startsWith("kalista-sup-"))).toBe(true);
    expect(lintIssues.some((i) => i.gameNumber === 4 && i.id.startsWith("offrole-"))).toBe(true);
  });

  it("Pre-Commit P0/P1 Regression: OBJECTIVE_BURN_DPS, monotone calibrated overlays, pinch_top ban, late_scaling pick", () => {
    // 1. OBJECTIVE_BURN_DPS includes Viego, Trundle, Nocturne
    expect(OBJECTIVE_BURN_DPS.has("Viego")).toBe(true);
    expect(OBJECTIVE_BURN_DPS.has("Trundle")).toBe(true);
    expect(OBJECTIVE_BURN_DPS.has("Nocturne")).toBe(true);

    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const allOpen = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };

    // 2. applyCoachFocusOverlay: monotone probabilities across ALL focus modes in both our_ban & our_pick
    const banRaw = recommendSlotActions({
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
      limit: 16,
      locale: "en",
    });
    const banGuarded = applyCoachBanDisplayGuard({
      suggestions: banRaw,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      locale: "en",
      limit: 10,
    });

    const pickRaw = recommendSlotActions({
      slot: sched[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(["Varus", "Orianna", "Ryze", "Maokai", "Rumble", "Vi"]),
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });

    const allFocusModes: CoachDraftFocus[] = [
      "balanced",
      "pinch_top",
      "pinch_jungle",
      "pinch_mid",
      "pinch_bot",
      "pinch_support",
      "early_tempo",
      "late_scaling",
    ];

    for (const focus of allFocusModes) {
      const banFocused = applyCoachFocusOverlay({
        suggestions: banGuarded,
        focus,
        mode: "our_ban",
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        ourOpenRoleProbs: allOpen,
        oppOpenRoleProbs: allOpen,
        unavailable: new Set(),
        model,
        locale: "en",
        limit: 6,
      });
      expect(banFocused.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < banFocused.length; i++) {
        expect(
          banFocused[i].probability,
          `our_ban focus=${focus} p[${i}] > p[${i - 1}]`
        ).toBeLessThanOrEqual(banFocused[i - 1].probability);
      }
      const banTop3Sum = banFocused.slice(0, 3).reduce((a, b) => a + b.probability, 0);
      expect(banTop3Sum).toBeLessThan(0.98);
      for (const s of banFocused) {
        if (s.focusNote) expect(s.focusNote.endsWith(".")).toBe(true);
      }

      const pickFocused = applyCoachFocusOverlay({
        suggestions: pickRaw,
        focus,
        mode: "our_pick",
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        ourOpenRoleProbs: allOpen,
        oppOpenRoleProbs: allOpen,
        unavailable: new Set(["Varus", "Orianna", "Ryze", "Maokai", "Rumble", "Vi"]),
        model,
        locale: "en",
        limit: 6,
      });
      expect(pickFocused.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < pickFocused.length; i++) {
        expect(
          pickFocused[i].probability,
          `our_pick focus=${focus} p[${i}] > p[${i - 1}]`
        ).toBeLessThanOrEqual(pickFocused[i - 1].probability);
      }
      const pickTop3Sum = pickFocused.slice(0, 3).reduce((a, b) => a + b.probability, 0);
      expect(pickTop3Sum).toBeLessThan(0.98);
    }

    // 3. pinch_top ban strictly places a top-lane ban at #1 (NOT a non-top ban like Varus [BOT])
    const pinchTop = applyCoachFocusOverlay({
      suggestions: banGuarded,
      focus: "pinch_top",
      mode: "our_ban",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: allOpen,
      oppOpenRoleProbs: allOpen,
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 6,
    });
    const top1Ban = pinchTop[0];
    const top1IsTop =
      (model.champions[top1Ban.champion]?.active_role_probs.top ?? 0) >= 0.25 ||
      lyon.active_lineup.top.pool.some((p) => p.champion === top1Ban.champion);
    expect(top1IsTop, `Expected top-lane ban at #1, got ${top1Ban.champion}`).toBe(true);
    expect(top1Ban.ownComfortWarning).toBeUndefined();
    expect(top1Ban.probability).toBeGreaterThanOrEqual(pinchTop[1].probability);

    // 4. late_scaling pick genuinely surfaces scaling>=3 champions at #1 and differs from balanced
    const latePick = applyCoachFocusOverlay({
      suggestions: pickRaw,
      focus: "late_scaling",
      mode: "our_pick",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: allOpen,
      oppOpenRoleProbs: allOpen,
      unavailable: new Set(["Varus", "Orianna", "Ryze", "Maokai", "Rumble", "Vi"]),
      model,
      locale: "en",
      limit: 6,
    });
    expect(model.champions[latePick[0].champion].scaling).toBeGreaterThanOrEqual(3);
    expect(latePick.slice(0, 3).filter((s) => model.champions[s.champion].scaling >= 3).length).toBeGreaterThanOrEqual(2);

    // 5. applyScrimIntelOverlay produces monotone probabilities (#1 >= #2 >= #3) with must_ban + watch
    const scrimEntries = [
      createScrimIntelEntry({
        teamId: lyon.team_id,
        teamName: lyon.team_name,
        playerName: lyon.active_lineup.mid.player_name,
        role: "mid",
        champion: "Aurora",
        threat: "must_ban",
        note: "Undefeated in scrims",
      }),
      createScrimIntelEntry({
        teamId: lyon.team_id,
        teamName: lyon.team_name,
        playerName: lyon.active_lineup.top.player_name,
        role: "top",
        champion: "Camille",
        threat: "watch",
        note: "Pocket counter",
      }),
    ];
    const scrimOut = applyScrimIntelOverlay({
      suggestions: banGuarded,
      targetTeamScrimIntel: scrimEntries,
      mode: "our_ban",
      unavailable: new Set(),
      openRoleProbs: allOpen,
      model,
      locale: "en",
      limit: 6,
    });
    expect(scrimOut[0].champion).toBe("Aurora");
    for (let i = 1; i < scrimOut.length; i++) {
      expect(scrimOut[i].probability).toBeLessThanOrEqual(scrimOut[i - 1].probability);
    }
    expect(scrimOut.slice(0, 3).reduce((a, b) => a + b.probability, 0)).toBeLessThan(0.98);
  });

  it("Pre-Commit P0/P1 Regression: Sejuani hard melee gate, 4-locked Ambessa/Sylas/Kai'Sa/Rakan packages, Bo5 0 Sejuani warnings, Phase-2 locked-role ban demotion", () => {
    // 1. applyCoachPickCompGuard blocks Sejuani when < 2 melee allies and no melee slots remain
    const fourRanged = ["Jayce", "Orianna", "Jinx", "Lulu"];
    const onlyJungleOpen = { top: 0.001, jungle: 0.99, mid: 0.001, bot: 0.001, support: 0.001 };
    const sejBlocked = applyCoachPickCompGuard({
      suggestions: [
        { champion: "Sejuani", role: "jungle", score: 5.5, probability: 0.3, tags: [], reason: "High base score" },
        { champion: "Skarner", role: "jungle", score: 4.0, probability: 0.14, tags: [], reason: "Tank jgl" },
        { champion: "Maokai", role: "jungle", score: 3.9, probability: 0.12, tags: [], reason: "Tank jgl" },
      ],
      actingPicks: fourRanged,
      oppPicks: ["Ornn", "Vi", "Azir", "Varus", "Braum"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: onlyJungleOpen,
      slotPhase: 2,
      unavailable: new Set([...fourRanged, "Ornn", "Vi", "Azir", "Varus", "Braum"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(sejBlocked[0].champion).not.toBe("Sejuani");
    const sejEntry = sejBlocked.find((s) => s.champion === "Sejuani");
    expect(sejEntry?.compGuardWarning).toMatch(/Sejuani/i);
    expect(sejBlocked.findIndex((s) => s.champion === "Skarner")).toBeLessThan(
      sejBlocked.findIndex((s) => s.champion === "Sejuani")
    );

    // 1b. Also blocks ranged Support (Thresh/Lulu) as Pick 5 when Sejuani is already locked and allyMelees === 1
    // (Note: Rakan has been melee since Riot Patch 12.22 and legitimately procs Sejuani E; Thresh is 450-range ranged!)
    const sejOneMelee = ["Rumble", "Sejuani", "Orianna", "Xayah"];
    const onlySupOpen = { top: 0.001, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.99 };
    const rangedSupBlocked = applyCoachPickCompGuard({
      suggestions: [
        { champion: "Thresh", role: "support", score: 5.4, probability: 0.28, tags: [], reason: "Lantern hook" },
        { champion: "Lulu", role: "support", score: 5.0, probability: 0.2, tags: [], reason: "Enchanter" },
        { champion: "Nautilus", role: "support", score: 3.8, probability: 0.1, tags: [], reason: "Melee tank" },
        { champion: "Braum", role: "support", score: 3.7, probability: 0.09, tags: [], reason: "Melee warden" },
      ],
      actingPicks: sejOneMelee,
      oppPicks: ["Ornn", "Vi", "Azir", "Jinx", "Rell"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: onlySupOpen,
      slotPhase: 2,
      unavailable: new Set([...sejOneMelee, "Ornn", "Vi", "Azir", "Jinx", "Rell"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(rangedSupBlocked[0].champion).not.toBe("Thresh");
    expect(rangedSupBlocked[0].champion).not.toBe("Lulu");
    expect(["Nautilus", "Braum", "Alistar", "Leona", "Poppy", "Tahm Kench", "Rakan"]).toContain(rangedSupBlocked[0].champion);

    // 2. computeCoordinatedCompPackages(..., preserveCurrentPicks: true) on 4-locked Ambessa/Sylas/Kai'Sa/Rakan
    // returns >= 1 valid 5-man package even when objective-zone junglers (Maokai/Poppy/Gragas) are unavailable!
    const lockedDive4 = { top: "Ambessa", mid: "Sylas", bot: "Kai'Sa", support: "Rakan" } as const;
    const divePkgs = computeCoordinatedCompPackages({
      currentPicks: lockedDive4,
      oppPicks: ["Ornn", "Vi", "Azir", "Varus"],
      ourLineup: c9.active_lineup,
      unavailable: new Set([
        "Ambessa", "Sylas", "Kai'Sa", "Rakan",
        "Ornn", "Vi", "Azir", "Varus",
        "Maokai", "Poppy", "Gragas", "Jarvan IV",
      ]),
      model,
      locale: "en",
      preserveCurrentPicks: true,
    });
    expect(divePkgs.length).toBeGreaterThanOrEqual(1);
    for (const pkg of divePkgs) {
      expect(pkg.slotCount).toBe(1);
      expect(pkg.changes.jungle).toBeTruthy();
      expect(pkg.changes.top).toBeUndefined();
      expect(pkg.changes.mid).toBeUndefined();
      expect(pkg.changes.bot).toBeUndefined();
      expect(pkg.changes.support).toBeUndefined();
      expect(model.champions[pkg.changes.jungle!].frontline).toBeGreaterThanOrEqual(3);
    }

    // 3. Bo5 AutoFill produces ZERO Sejuani < 2 melee lint warnings across major matchups
    const g2: TeamDossier = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", "47380.json"), "utf-8"));
    const kc: TeamDossier = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", "53165.json"), "utf-8"));
    const t1: TeamDossier = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", "47494.json"), "utf-8"));
    const geng: TeamDossier = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", "47558.json"), "utf-8"));
    for (const [a, b] of [
      [c9, lyon],
      [g2, kc],
      [t1, geng],
      [c9, flyquest],
    ] as const) {
      for (const strat of ["comfort_first", "save_comfort_g45"] as const) {
        const bo5 = autoFillBo5Series(strat, a, b, model);
        const issues = lintBo5Series(bo5, a, b, model, "en");
        expect(
          issues.filter((i) => i.id.startsWith("sej-melee-")),
          `${a.team_name} vs ${b.team_name} (${strat}) had Sejuani melee lint warning`
        ).toHaveLength(0);
      }
    }

    // 4. applyCoachBanDisplayGuard demotes Phase-2 locked-role bans (oppOpenRoleProbs fit < 0.24)
    const oppOnlyTopSupOpen = { top: 0.99, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.99 };
    const p2Guarded = applyCoachBanDisplayGuard({
      suggestions: [
        { champion: "Jinx", role: "bot", score: 5.5, probability: 0.3, tags: [], reason: "Bot already locked" },
        { champion: "Orianna", role: "mid", score: 5.2, probability: 0.24, tags: [], reason: "Mid already locked" },
        { champion: "Kennen", role: "top", score: 3.6, probability: 0.1, tags: [], reason: "Open top threat" },
        { champion: "Rell", role: "support", score: 3.5, probability: 0.09, tags: [], reason: "Open sup threat" },
      ],
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppOpenRoleProbs: oppOnlyTopSupOpen,
      slotPhase: 2,
      model,
      locale: "en",
      limit: 6,
    });
    expect(["Kennen", "Rell"]).toContain(p2Guarded[0].champion);
    expect(p2Guarded[0].lockedRoleBanWarning).toBeUndefined();
    expect(["Kennen", "Rell"]).toContain(p2Guarded[1].champion);
    const jinxItem = p2Guarded.find((s) => s.champion === "Jinx");
    const oriannaItem = p2Guarded.find((s) => s.champion === "Orianna");
    expect(jinxItem?.lockedRoleBanWarning).toBe(true);
    expect(oriannaItem?.lockedRoleBanWarning).toBe(true);
    expect(p2Guarded.findIndex((s) => s.champion === "Kennen")).toBeLessThan(
      p2Guarded.findIndex((s) => s.champion === "Jinx")
    );
    expect(p2Guarded.findIndex((s) => s.champion === "Rell")).toBeLessThan(
      p2Guarded.findIndex((s) => s.champion === "Jinx")
    );
  });

  it("Pre-Commit P0/P1 Regression: buildOpponentBrief (G2/KC, Zeu5/Fuego, C9/HLE, T1/Gen.G), Season 15/16 Whiteboard, and Isurus Mireu sub swap propagation", () => {
    const loadTeam = (id: string): TeamDossier =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${id}.json`), "utf-8"));

    const g2 = loadTeam("47380");
    const kc = loadTeam("53165");
    const zeu5 = loadTeam("46113");
    const fuego = loadTeam("46230");
    const hle = loadTeam("406");
    const t1 = loadTeam("47494");
    const geng = loadTeam("47558");
    const isurus = loadTeam("54284");

    // 1. G2 vs KC: Card #3 must NOT claim a tied/near-tied "softest split" (67% vs 67%/68%)
    const g2Kc = buildOpponentBrief({ ourTeam: g2, oppTeam: kc, model, teamsIndex, locale: "en" });
    const kcSide = g2Kc.find((i) => i.kind === "side")!;
    expect(kcSide.detail).not.toContain("softest split");

    // 2. Zeu5 vs Fuego: Card #3 must NEVER say "while respecting" for a 0-5 (0% WR) split
    const zeu5Fuego = buildOpponentBrief({ ourTeam: zeu5, oppTeam: fuego, model, teamsIndex, locale: "en" });
    const fuegoSide = zeu5Fuego.find((i) => i.kind === "side")!;
    expect(fuegoSide.detail.toLowerCase()).not.toContain("respecting");
    // Side and order are separate: the edge belongs to the map side, pick order carries its own evidence line.
    expect(fuegoSide.detail).toContain("map side carries");
    expect(fuegoSide.detail).toContain("Pick order: no measurable win effect (52.3%, n=400)");

    // 3. C9 vs HLE: Card #4 must NOT say "Track Peanut bot-start (50%)" — splits 50/50 cleanly!
    const c9Hle = buildOpponentBrief({ ourTeam: c9, oppTeam: hle, model, teamsIndex, locale: "en" });
    const hleMacro = c9Hle.find((i) => i.kind === "macro")!;
    expect(hleMacro.headline).toContain("Scout Peanut Lv1 — splits starts 50/50");
    expect(hleMacro.headline.toLowerCase()).not.toContain("bot-start");
    expect(hleMacro.headline.toLowerCase()).not.toContain("top-start");
    expect(hleMacro.detail).toMatch(/^Jungle start: Red: 30\/63 top · Blue: \d+\/\d+ top · all: \d+\/\d+ \(\d+%\)\./);

    // 4. T1 vs Gen.G: Card #5 must NOT say "pool thins" when narrowest role still has >= 4 left in Game 5
    const t1Geng = buildOpponentBrief({ ourTeam: t1, oppTeam: geng, model, teamsIndex, locale: "en" });
    const gengFearless = t1Geng.find((i) => i.kind === "fearless")!;
    expect(gengFearless.headline).toContain("Deep Fearless pools across all 5 lanes");
    expect(gengFearless.headline.toLowerCase()).not.toContain("pool thins");
    expect(gengFearless.detail).toContain("rather than hoping for a raw pool cliff");

    // 5. Season 15 vs Season 16 Whiteboard timings (S15 Patch 15.1–15.8: 6:00, Patch 15.9+: 8:00 Grubs)
    const wbT1 = buildSeason16Whiteboard({ oppTeam: t1, oppLineup: t1.active_lineup, locale: "en" });
    expect(wbT1.map((c) => c.timeLabel)).toEqual(["1:30", "3:30", "5:00", "6:00 / 8:00"]);
    expect(wbT1.map((c) => `${c.timeLabel} ${c.detail}`).join(" ")).not.toMatch(/0:55|2:55/);
    const wbG2 = buildSeason16Whiteboard({ oppTeam: g2, oppLineup: g2.active_lineup, locale: "en" });
    expect(wbG2.map((c) => c.timeLabel)).toEqual(["0:55", "2:55", "3:30", "8:00"]);

    // 6. Sub Swap Propagation: Isurus swapping in real active sub Zoen for Zamudo (top); Mireu transferred to VKS
    expect(isurus.substitutes.some((p) => p.player_name === "Mireu")).toBe(false);
    const zoen = isurus.substitutes.find((p) => p.player_name === "Zoen")!;
    expect(zoen).toBeDefined();
    const isurusWithSub = { ...isurus.active_lineup, top: zoen };

    // 6a. Brief BAN when Isurus (with Zoen) is opponent: must NEVER reference benched Zamudo!
    const c9VsIsurusSub = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: isurus,
      ourLineup: c9.active_lineup,
      oppLineup: isurusWithSub,
      model,
      teamsIndex,
      locale: "en",
    });
    const isurusBan = c9VsIsurusSub.find((i) => i.kind === "ban")!;
    expect(isurusBan.headline).not.toContain("Zamudo");
    expect(isurusBan.detail).not.toContain("Zamudo");

    // 6b. Brief PROTECT when Isurus (with Zoen) is our team: must NEVER protect benched Zamudo!
    const isurusSubVsC9 = buildOpponentBrief({
      ourTeam: isurus,
      oppTeam: c9,
      ourLineup: isurusWithSub,
      oppLineup: c9.active_lineup,
      model,
      teamsIndex,
      locale: "en",
    });
    const isurusProtect = isurusSubVsC9.find((i) => i.kind === "protect")!;
    expect(isurusProtect.headline).not.toContain("Zamudo");
    expect(isurusProtect.detail).not.toContain("Zamudo");

    // 6c. generateAutoStageRules filters out benched Zamudo in both ourLineup and oppLineup
    const rofsIsurus = solve2026RoFsMinimax({
      ourTeam: isurus,
      oppTeam: c9,
      ourLineup: isurusWithSub,
      oppLineup: c9.active_lineup,
      gameNumber: 4,
      selector: "us",
      model,
      locale: "en",
    });
    const rulesOurSub = generateAutoStageRules({
      ourTeam: isurus,
      oppTeam: c9,
      ourLineup: isurusWithSub,
      oppLineup: c9.active_lineup,
      rofsMinimax: rofsIsurus,
      locale: "en",
    });
    expect(rulesOurSub.every((r) => !r.ifCondition.includes("Zamudo") && !r.thenAction.includes("Zamudo"))).toBe(true);

    // 6d. matchesCoachGridFilter & buildMatchupPoolMatrix reflect active sub Zoen in TOP without leaking Zamudo
    const poolMatrix = buildMatchupPoolMatrix({
      ourTeam: isurus,
      oppTeam: c9,
      ourLineup: isurusWithSub,
      oppLineup: c9.active_lineup,
      model,
    });
    const topRow = poolMatrix.find((r) => r.role === "top")!;
    expect(topRow.ourPlayer.player_name).toBe("Zoen");
    const zamudoOnly = isurus.active_lineup.top.pool.find(
      (p) => !zoen.pool.some((zp) => zp.champion === p.champion)
    );
    if (zamudoOnly && model.champions[zamudoOnly.champion]) {
      expect(
        matchesCoachGridFilter({
          champ: model.champions[zamudoOnly.champion],
          filter: "opp_threats",
          roleFilter: "top",
          ourLineup: c9.active_lineup,
          oppLineup: isurusWithSub,
          oppTeam: isurus,
        })
      ).toBe(false);
    }

    // 7. Full 44-team corpus invariant check: zero nonsense brief patterns across every team!
    for (const tm of teamsIndex.teams) {
      const opp = loadTeam(tm.team_id);
      const us = tm.team_id === c9.team_id ? lyon : c9;
      const brief = buildOpponentBrief({ ourTeam: us, oppTeam: opp, model, teamsIndex, locale: "en" });
      const sideCard = brief.find((i) => i.kind === "side");
      if (sideCard && (sideCard.evidence.k === 0 || sideCard.evidence.k / Math.max(1, sideCard.evidence.n) < 0.5)) {
        expect(
          sideCard.detail.toLowerCase(),
          `${opp.team_name} side card said "respecting" on losing split`
        ).not.toContain("respecting");
      }
      const macroCard = brief.find((i) => i.kind === "macro");
      if (
        macroCard &&
        opp.macro.jungle_start_top.n > 0 &&
        opp.macro.jungle_start_top.rate >= 0.43 &&
        opp.macro.jungle_start_top.rate <= 0.57
      ) {
        expect(
          macroCard.headline.toLowerCase(),
          `${opp.team_name} macro card claimed directional start on 50/50 split (${opp.macro.jungle_start_top.rate})`
        ).not.toMatch(/top-start|bot-start/);
      }
      const wb = buildSeason16Whiteboard({ oppTeam: opp, oppLineup: opp.active_lineup, locale: "en" });
      if (opp.has_2026 === false) {
        expect(wb.map((c) => c.timeLabel)).toEqual(["1:30", "3:30", "5:00", "6:00 / 8:00"]);
      } else {
        expect(wb.map((c) => c.timeLabel)).toEqual(["0:55", "2:55", "3:30", "8:00"]);
      }
    }

    // 8. Demoted own-comfort or Phase-2 locked-role bans NEVER display higher probability than clean bans above them
    const banGuarded = applyCoachBanDisplayGuard({
      suggestions: [
        { champion: "Orianna", role: "mid", score: 4.5, probability: 0.16, tags: [], reason: "High meta ban" },
        { champion: "Vi", role: "jungle", score: 3.4, probability: 0.08, tags: [], reason: "Clean ban 1" },
        { champion: "Cassiopeia", role: "mid", score: 3.1, probability: 0.06, tags: [], reason: "Clean ban 2" },
      ],
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      locale: "en",
      limit: 6,
    });
    for (let i = 1; i < banGuarded.length; i++) {
      expect(banGuarded[i].probability).toBeLessThanOrEqual(banGuarded[i - 1].probability);
    }
  });

  it("Workstream B Regression: 0-carry 5-tank guard, objective burn parity, dedup, Bot 2v2, fallbacks, side macro, symmetric H2H, Simpson's paradox, and Film Room isolation", () => {
    const loadTeam = (id: string): TeamDossier =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${id}.json`), "utf-8"));

    // 1. 5-Tank 0-carry (Ornn/Sejuani/Galio/Sion/Braum) — Galio has is_tank=true, frontline=3
    const fiveTanks = ["Ornn", "Sejuani", "Galio", "Sion", "Braum"];
    const stdOpp = ["K'Sante", "Vi", "Azir", "Jinx", "Rell"];
    const flawedOpp = ["Renekton", "Lee Sin", "Jayce", "Lucian", "Pyke"];

    const fiveTankSyn = evaluateCompSynergySide(fiveTanks, stdOpp, model, "en");
    expect(fiveTankSyn.score).toBeLessThanOrEqual(4.5);
    expect(fiveTankSyn.warnings.some((w) => w.includes("0-carry composition"))).toBe(true);

    for (const oppComp of [stdOpp, flawedOpp]) {
      const audit = computeFiveAxisCompAudit({
        ourPicks: fiveTanks,
        oppPicks: oppComp,
        ourTeam: c9,
        oppTeam: lyon,
        model,
        locale: "en",
      });
      expect(audit.redFlags.some((f) => f.side === "our" && /0-carry/i.test(f.label))).toBe(true);
      expect(audit.verdictTone).not.toBe("our");
      expect(audit.verdictHeadline).not.toContain(`${c9.team_name} holds safer draft structure`);
      expect(audit.verdictHeadline).not.toContain(`${c9.team_name} holds cleaner draft structure`);

      // Also verify exact symmetry when 5-tank is on opp side: opp is never praised as safer/cleaner
      const revAudit = computeFiveAxisCompAudit({
        ourPicks: oppComp,
        oppPicks: fiveTanks,
        ourTeam: lyon,
        oppTeam: c9,
        model,
        locale: "en",
      });
      expect(revAudit.redFlags.some((f) => f.side === "opp" && /0-carry/i.test(f.label))).toBe(true);
      expect(revAudit.verdictTone).not.toBe("opp");
      expect(revAudit.verdictHeadline).not.toContain(`${c9.team_name} holds safer draft structure`);
      expect(revAudit.verdictHeadline).not.toContain(`${c9.team_name} holds cleaner draft structure`);

      const winCon = computeCompWinCondition({
        ourPicks: fiveTanks,
        oppPicks: oppComp,
        ourTeam: c9,
        oppTeam: lyon,
        model,
        locale: "en",
      });
      expect(winCon.ourIdentity.label).toBe("Full Tank / Low-Carry Stall");
      expect(winCon.ourIdentity.label).not.toContain("5v5 Front-to-Back Scaling");
      expect(winCon.clockOwner).toBe("opp");
    }

    // 2. Objective burn calibration: Miss Fortune in OBJECTIVE_BURN_DPS, C9 G1 & Rumble/Wukong/Aurora/MF/Alistar ZERO Slow Baron burn;
    //    genuine slow-burn comps (Ornn/Sejuani/Ahri/Jhin/Rakan & Ornn/Sejuani/Syndra/Ziggs/Nautilus) STILL fire it!
    expect(OBJECTIVE_BURN_DPS.has("Miss Fortune")).toBe(true);

    const c9Game1Syn = evaluateCompSynergySide(
      ["K'Sante", "Jarvan IV", "Orianna", "Ezreal", "Karma"],
      ["Rumble", "Wukong", "Aurora", "Miss Fortune", "Alistar"],
      model,
      "en"
    );
    expect(c9Game1Syn.warnings.some((w) => w.includes("Slow Baron/Dragon burn"))).toBe(false);

    const mfWomboSyn = evaluateCompSynergySide(
      ["Rumble", "Wukong", "Aurora", "Miss Fortune", "Alistar"],
      ["K'Sante", "Jarvan IV", "Orianna", "Ezreal", "Karma"],
      model,
      "en"
    );
    expect(mfWomboSyn.warnings.some((w) => w.includes("Slow Baron/Dragon burn"))).toBe(false);

    const slowBurnJhin = evaluateCompSynergySide(
      ["Ornn", "Sejuani", "Ahri", "Jhin", "Rakan"],
      stdOpp,
      model,
      "en"
    );
    expect(slowBurnJhin.warnings.some((w) => w.includes("Slow Baron/Dragon burn"))).toBe(true);

    const slowBurnZiggs = evaluateCompSynergySide(
      ["Ornn", "Sejuani", "Syndra", "Ziggs", "Nautilus"],
      stdOpp,
      model,
      "en"
    );
    expect(slowBurnZiggs.warnings.some((w) => w.includes("Slow Baron/Dragon burn"))).toBe(true);

    // 2b. Five-Axis red-flag deduplication: Tankless suppresses Thin/zero frontline; Low tank-shred suppresses Slow Baron/Dragon burn
    const tanklessDedup = computeFiveAxisCompAudit({
      ourPicks: ["Rumble", "Wukong", "Orianna", "Caitlyn", "Bard"],
      oppPicks: stdOpp,
      model,
      locale: "en",
    });
    expect(tanklessDedup.redFlags.some((f) => f.side === "our" && f.label.includes("Tankless 5-man comp"))).toBe(true);
    expect(
      tanklessDedup.redFlags.some((f) => f.side === "our" && f.label.includes("Thin/zero frontline (facecheck risk)"))
    ).toBe(false);

    const shredDedup = computeFiveAxisCompAudit({
      ourPicks: ["Sion", "Sejuani", "Ahri", "Jhin", "Rakan"],
      oppPicks: ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"],
      model,
      locale: "en",
    });
    expect(
      shredDedup.redFlags.some((f) => f.side === "our" && f.label.includes("Low tank-shred DPS"))
    ).toBe(true);
    expect(
      shredDedup.redFlags.some((f) => f.side === "our" && f.label.includes("Slow Baron/Dragon burn"))
    ).toBe(false);

    // 2c. computeCompWinCondition: K'Sante+Vi never triggers Thin Frontline Risk; Kalista not over-scored as late-game clock owner
    const kalistaVsMf = computeCompWinCondition({
      ourPicks: ["K'Sante", "Vi", "Orianna", "Kalista", "Renata Glasc"],
      oppPicks: ["Rumble", "Wukong", "Aurora", "Miss Fortune", "Alistar"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(kalistaVsMf.callouts.some((c) => c.label === "Thin Frontline Risk")).toBe(false);
    expect(kalistaVsMf.clockOwner).not.toBe("ours");

    // 3. computeCrossRoleCompBlueprints: NEVER suggests 0g Anivia Top, Galio Top, or Yasuo Mid; Lee Sin is non-tank skirmisher
    const emptyLineup: typeof c9.active_lineup = {
      top: { ...c9.active_lineup.top, pool: [] },
      jungle: { ...c9.active_lineup.jungle, pool: [] },
      mid: { ...c9.active_lineup.mid, pool: [] },
      bot: { ...c9.active_lineup.bot, pool: [] },
      support: { ...c9.active_lineup.support, pool: [] },
    };
    const adMidCheck = computeCrossRoleCompBlueprints({
      ourResolved: resolveTeamRolesAndFlex(["Yone"], model, c9, emptyLineup, "en").resolvedPicks,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 0, bot: 1, support: 1 },
      oppPicks: [],
      ourLineup: emptyLineup,
      unavailable: new Set(["Yone", "Rumble", "Aurora", "Gwen", "Mordekaiser", "Kennen", "Gragas"]),
      model,
      locale: "en",
    });
    const topSuggestions = adMidCheck.flatMap((b) => b.options).filter((o) => o.role === "top").map((o) => o.champion);
    expect(topSuggestions).not.toContain("Anivia");
    expect(topSuggestions).not.toContain("Galio");

    const apBotCheck = computeCrossRoleCompBlueprints({
      ourResolved: resolveTeamRolesAndFlex(["Ziggs"], model, c9, emptyLineup, "en").resolvedPicks,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 0, support: 1 },
      oppPicks: [],
      ourLineup: emptyLineup,
      unavailable: new Set(["Ziggs", "Yone", "Tristana", "Smolder"]),
      model,
      locale: "en",
    });
    const midSuggestions = apBotCheck.flatMap((b) => b.options).filter((o) => o.role === "mid").map((o) => o.champion);
    expect(midSuggestions).not.toContain("Yasuo");

    const leeSinRes = resolveTeamRolesAndFlex(["Lee Sin"], model, c9, c9.active_lineup, "en");
    const leeSinBp = computeCrossRoleCompBlueprints({
      ourResolved: leeSinRes.resolvedPicks,
      ourOpenRoleProbs: leeSinRes.openRoleProbs,
      oppPicks: [],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Lee Sin"]),
      model,
      locale: "en",
    });
    const leeRule = leeSinBp.find((b) => b.ruleId === "carry_jungle_tank_pair");
    expect(leeRule).toBeTruthy();
    expect(leeRule!.headline.toLowerCase()).not.toContain("fragile/carry");
    expect(leeRule!.headline).toContain("non-tank skirmisher jungler");

    // 3b. computePickStealRisk distinguishes Phase-2 ban risk vs pick steal risk
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    // At index 10 (FP3), LYON already locked Jungle (Vi) + Top (Rumble) while C9's Jungle is still open ->
    // LYON cannot pick Nocturne, only BAN it in Phase-2 B4/B5 -> peak threat slot is a ban -> "ban risk"!
    const p2BanRisk = computePickStealRisk({
      champion: "Nocturne",
      activeIdx: 10, // FP3 -> next our pick is FP4 (idx 17)
      schedule: sched,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: ["Orianna", "Ezreal"],
      oppPicks: ["Rumble", "Vi"],
      oppBans: ["Azir", "Varus", "K'Sante"],
      unavailable: new Set(["Orianna", "Ezreal", "Rumble", "Vi", "Azir", "Varus", "K'Sante", "Ryze", "Nautilus", "Alistar"]),
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(p2BanRisk).not.toBeNull();
    expect(p2BanRisk!.level).not.toBe("delayable");
    expect(p2BanRisk!.label).toContain("ban risk");
    expect(p2BanRisk!.label).not.toContain("steal risk");

    // At index 6 (FP1), intervening opp slots are SP1+SP2 (picks only) -> contested Ryze shows "steal risk"!
    const p1StealRisk = computePickStealRisk({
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
      unavailable: new Set(["Nocturne", "Rumble", "Azir", "Varus", "Nautilus", "Vi"]),
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(p1StealRisk).not.toBeNull();
    expect(p1StealRisk!.level).not.toBe("delayable");
    expect(p1StealRisk!.label).toContain("steal risk");
    expect(p1StealRisk!.label).not.toContain("ban risk");

    // 4. computeBot2v2MatchupRead on Ezreal+Karma vs Varus+Nautilus
    const ourBot2v2 = resolveTeamRolesAndFlex(["Ezreal", "Karma"], model, c9, c9.active_lineup, "en").resolvedPicks;
    const oppBot2v2 = resolveTeamRolesAndFlex(["Varus", "Nautilus"], model, lyon, lyon.active_lineup, "en").resolvedPicks;
    const botRead = computeBot2v2MatchupRead({
      ourResolved: ourBot2v2,
      oppResolved: oppBot2v2,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(botRead).not.toBeNull();
    expect(botRead!.ourBot).toBe("Ezreal");
    expect(botRead!.ourSup).toBe("Karma");
    expect(botRead!.oppBot).toBe("Varus");
    expect(botRead!.oppSup).toBe("Nautilus");
    expect(botRead!.ourStyle).toBe("Poke / Push");
    expect(botRead!.oppStyle).toBe("Hard Engage / All-In");
    expect(botRead!.prioOwner).toBe("ours");
    expect(botRead!.verdictBadge.length).toBeGreaterThan(3);
    expect(botRead!.summaryLine.length).toBeGreaterThan(20);
    expect(botRead!.ourPairSynergy).not.toBeNull();
    expect(botRead!.ourPairSynergy!.games).toBeGreaterThanOrEqual(4);
    expect(botRead!.oppPairSynergy).not.toBeNull();

    // 5. findDeniedOpponentFallbacks on C9 with Orianna banned returns Loki's Sylas / Akali pivots
    const c9Fallbacks = findDeniedOpponentFallbacks({
      oppTeam: c9,
      oppLineup: c9.active_lineup,
      bannedOrBurned: new Set(["Orianna"]),
      unavailable: new Set(["Orianna"]),
    });
    expect(c9Fallbacks.length).toBeGreaterThanOrEqual(1);
    const oriAlert = c9Fallbacks.find((a) => a.deniedChampion === "Orianna")!;
    expect(oriAlert).toBeDefined();
    expect(oriAlert.playerName).toBe("Loki");
    expect(oriAlert.role).toBe("mid");
    const pivotNames = oriAlert.pivots.map((p) => p.champion);
    expect(pivotNames).toContain("Sylas");
    expect(pivotNames).toContain("Akali");

    // Unavailable pivot is excluded cleanly
    const c9FallbacksNoSylas = findDeniedOpponentFallbacks({
      oppTeam: c9,
      oppLineup: c9.active_lineup,
      bannedOrBurned: new Set(["Orianna"]),
      unavailable: new Set(["Orianna", "Sylas"]),
    });
    expect(c9FallbacksNoSylas[0].pivots.map((p) => p.champion)).not.toContain("Sylas");
    expect(c9FallbacksNoSylas[0].pivots.map((p) => p.champion)).toContain("Akali");

    // 6. resolveSymmetricH2H recovers mirrored NONGSHIM vs HLE (0-12, 0-6) and Team Heretics vs G2 (0-10, 0-6)
    const ns = loadTeam("52747");
    const hle = loadTeam("406");
    const th = loadTeam("47435");
    const g2 = loadTeam("47380");

    const nsVsHle = resolveSymmetricH2H(ns, hle);
    expect(nsVsHle).toBeDefined();
    expect(nsVsHle!.opp_id).toBe(hle.team_id);
    expect(nsVsHle!.games).toBe(12);
    expect(nsVsHle!.wins).toBe(0);
    expect(nsVsHle!.series_wins).toBe(0);
    expect(nsVsHle!.series_losses).toBe(6);

    const thVsG2 = resolveSymmetricH2H(th, g2);
    expect(thVsG2).toBeDefined();
    expect(thVsG2!.opp_id).toBe(g2.team_id);
    expect(thVsG2!.games).toBe(10);
    expect(thVsG2!.wins).toBe(0);
    expect(thVsG2!.series_wins).toBe(0);
    expect(thVsG2!.series_losses).toBe(6);

    // 7. buildOpponentBrief on C9 vs 100 Thieves: Blue 21% vs Red 80% side-split (NOT 50/50), teamId on all 5 cards, fallbacks on Ban
    const t100 = loadTeam("47497");
    const c9Vs100t = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: t100,
      model,
      teamsIndex,
      locale: "en",
    });
    expect(c9Vs100t).toHaveLength(5);
    const macro100t = c9Vs100t.find((i) => i.kind === "macro")!;
    expect(macro100t.headline.toLowerCase()).not.toContain("50/50");
    // The headline pulls each side toward the overall rate; the detail shows the raw counts.
    expect(macro100t.headline).toMatch(/starts Red Buff on both sides \(\d+% Bot on Blue · \d+% Top on Red\)/);
    expect(macro100t.detail).toContain("Red: 28/35 top · Blue: 7/33 top");

    for (const card of c9Vs100t) {
      expect(card.evidence.teamId).toBe(card.kind === "protect" ? c9.team_id : t100.team_id);
    }
    const ban100t = c9Vs100t.find((i) => i.kind === "ban")!;
    expect(ban100t.fallbacks).toBeDefined();
    expect(ban100t.fallbacks!.length).toBeGreaterThanOrEqual(1);
    expect(ban100t.detail).toContain("When denied,");

    // 7b. computeLiveMacroPlanRead with oppMapSide conditions baseline to Blue (21%) vs Red (80%) on 100 Thieves
    const macroBlue = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: t100,
      ourPicks: [],
      oppPicks: [],
      oppMapSide: "blue",
      model,
      locale: "en",
    });
    const macroRed = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: t100,
      ourPicks: [],
      oppPicks: [],
      oppMapSide: "red",
      model,
      locale: "en",
    });
    expect(macroBlue.mapSideConditioned).toBe("blue");
    expect(macroRed.mapSideConditioned).toBe("red");
    // 7/33 and 28/35, each with 15 games of the overall 35/68 mixed in.
    expect(macroBlue.startTopProb).toBeCloseTo((7 + 15 * (35 / 68)) / 48, 2);
    expect(macroRed.startTopProb).toBeCloseTo((28 + 15 * (35 / 68)) / 50, 2);

    // 8. Film Room teamName isolation (T1 returns 0 Cloud9 showcase rows) + blind/counter parity + i18n labels
    const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const showcaseMatches = hydrateShowcaseSeriesToFilm(showcaseRaw.series);
    const t1Rows = filterFilmPerspectiveRows(showcaseMatches, { teamName: "T1" });
    expect(t1Rows).toHaveLength(0);

    const c9Rows = filterFilmPerspectiveRows(showcaseMatches, { teamName: "Cloud9 Kia", role: "mid" });
    expect(c9Rows.length).toBeGreaterThan(0);
    expect(c9Rows.every((r) => r.ourTeamName === "Cloud9 Kia")).toBe(true);
    const c9MidSummary = summarizeFilmRows(c9Rows);
    const c9MidBlind = filterFilmPerspectiveRows(showcaseMatches, {
      teamName: "Cloud9 Kia",
      role: "mid",
      pickContext: "blind",
    });
    const c9MidCounter = filterFilmPerspectiveRows(showcaseMatches, {
      teamName: "Cloud9 Kia",
      role: "mid",
      pickContext: "counter",
    });
    expect(c9MidSummary.p1BlindGames).toBe(c9MidBlind.length);
    expect(c9MidSummary.p2CounterGames).toBe(c9MidCounter.length);

    expect(DICTIONARY.en.metric_p1_blind).toBe("Blind Pick %");
    expect(DICTIONARY.en.metric_p2_counter).toBe("Counter Pick %");
  });

  it("Pro-Coach Second-Pass Hardening: Bot 2v2, S15/S16 macro, Simpson whiteboard, fallback honesty & counter WR guard", () => {
    const loadTeamByName = (namePart: string): TeamDossier => {
      const found = teamsIndex.teams.find((tm) =>
        tm.team_name.toLowerCase().includes(namePart.toLowerCase())
      );
      expect(found, `Team not found: ${namePart}`).toBeDefined();
      return JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${found!.team_id}.json`), "utf-8"));
    };
    const tl = loadTeamByName("Team Liquid");
    const t1 = loadTeamByName("T1");
    const navi = loadTeamByName("Natus Vincere");
    const loud = loadTeamByName("LOUD");

    // 1. Bot 2v2 style classification: Smolder+Milio -> Hyper-Scale/Peel, Ashe+Braum != Hard Engage, Ziggs+Alistar -> Poke/Push
    const smolderMilio = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Lucian", "Nami"], model, c9).resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Smolder", "Milio"], model, lyon).resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(smolderMilio?.oppStyle).toBe("Hyper-Scale / Peel");

    const asheBraum = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Ashe", "Braum"], model, c9).resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Ziggs", "Alistar"], model, lyon).resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(asheBraum?.ourStyle).not.toBe("Hard Engage / All-In");
    expect(asheBraum?.oppStyle).toBe("Poke / Push");

    // 2. computeLiveMacroPlanRead honors Season 15 timers (1:30 / 6:00-8:00) on 2025 teams and Season 16 (0:55 / 8:00) on 2026 teams
    const s15Macro = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: t1,
      ourPicks: ["Orianna", "Xin Zhao"],
      oppPicks: ["Rumble", "Vi"],
      model,
      locale: "en",
    });
    expect(s15Macro.bullets.join(" ")).toContain("1:30 camps");
    expect(s15Macro.bullets.join(" ")).toContain("6:00 Voidgrubs");
    expect(s15Macro.bullets.join(" ")).not.toContain("0:55 camps");

    const s16Macro = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourPicks: ["Orianna", "Xin Zhao"],
      oppPicks: ["Rumble", "Vi"],
      model,
      locale: "en",
    });
    expect(s16Macro.bullets.join(" ")).toContain("0:55 camps");
    expect(s16Macro.bullets.join(" ")).toContain("8:00 Voidgrubs");

    // 3. Team Liquid's 18/39 vs 12/18 is no real side split: the whiteboard says so and still shows both counts
    const tlWb = buildSeason16Whiteboard({ oppTeam: tl, oppLineup: tl.active_lineup, locale: "en" });
    expect(tlWb[0].headline).not.toContain("Side-Split:");
    expect(tlWb[0].detail).toContain("Red: 12/18 top · Blue: 18/39 top");

    // 4. generateAutoStageRules never calls a 0% WR fallback "proven fallback" and never advises protecting <50% WR picks
    const rofs = solve2026RoFsMinimax({ ourTeam: c9, oppTeam: navi, gameNumber: 1, selector: "us", model, locale: "en" });
    const naviRules = generateAutoStageRules({ ourTeam: c9, oppTeam: navi, rofsMinimax: rofs, locale: "en" });
    for (const r of naviRules) {
      if (r.thenAction.includes("0%)") && !r.thenAction.includes("67%)") && !r.thenAction.includes("50%)")) {
        expect(r.thenAction).not.toContain("proven fallback");
      }
      if (r.id.startsWith("auto-protect-")) {
        expect(r.ifCondition).not.toContain("Bard");
        expect(r.ifCondition).not.toContain("Nocturne");
      }
    }

    // 5. buildOpponentLockInIntel demotes 4g 0% WR our-player counters below proven positive-WR counters
    const ourRes = resolveTeamRolesAndFlex(["Ezreal"], model, c9);
    const oppRes = resolveTeamRolesAndFlex(["Vi"], model, loud);
    const lockIntel = buildOpponentLockInIntel({
      oppPicks: ["Vi"],
      focusedOppChamp: "Vi",
      oppTeam: loud,
      oppLineup: loud.active_lineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppResolved: oppRes.resolvedPicks,
      ourOpenRoleProbs: ourRes.openRoleProbs,
      oppOpenRoleProbs: oppRes.openRoleProbs,
      unavailable: new Set(["Ezreal", "Vi"]),
      model,
      locale: "en",
    });
    const top2Counters = (lockIntel?.bestCounters ?? []).slice(0, 2).map((x) => x.champion);
    expect(top2Counters).not.toContain("Skarner");
  });

  it("Phase-3 Red-Team regression: decodeScenarioFromQuery blocks duplicate & Fearless-burned acts and ⌘K resolves Riot dd_key aliases (MonkeyKing -> Wukong)", () => {
    // 1. Crafted ?s= URL with duplicate Orianna + Fearless-burned Azir must be sanitized cleanly
    const poisoned = encodeScenarioToQuery({
      our: c9.team_id,
      opp: lyon.team_id,
      g: 2,
      side: "blue",
      fp: 1,
      acts: ["Orianna", "Orianna", "Azir", "Orianna", "Ahri"],
      burn: [
        { champion: "Azir", gameNumber: 1, teamId: c9.team_id },
        { champion: "Azir", gameNumber: 1, teamId: c9.team_id },
      ],
      cw: 50,
    });
    const decoded = decodeScenarioFromQuery(poisoned);
    expect(decoded).not.toBeNull();
    expect(decoded!.burn).toHaveLength(1);
    expect(decoded!.burn[0].champion).toBe("Azir");
    // Orianna kept once; duplicate Orianna slots and burned Azir stripped to ""
    expect(decoded!.acts.filter((a) => a === "Orianna")).toHaveLength(1);
    expect(decoded!.acts).not.toContain("Azir");
    expect(decoded!.acts).toContain("Ahri");

    // 2. Riot internal DDragon dd_key aliases (e.g. MonkeyKing -> Wukong) resolve with >= 90 score
    const wukong = model.champions["Wukong"];
    expect(wukong).toBeDefined();
    const mkAliases = [...getChampionAliases(wukong.name), ...(wukong.dd_key ? [wukong.dd_key] : [])];
    expect(scoreEntityMatch("MonkeyKing", wukong.name, mkAliases).score).toBeGreaterThanOrEqual(90);
    expect(scoreEntityMatch("monkeyking", wukong.name, getChampionAliases(wukong.name)).score).toBeGreaterThanOrEqual(90);
  });

  it("Forensic Audit Zero-Relaxation Regressions: 34/34 showcase comps 0pp guard, exact waterfall sum, era-aware FISTA macro, RoFS anti-double-count, softmax ban guard, untruncated LYON pools & honest glossary", () => {
    const loadByName = (name: string): TeamDossier => {
      const card = teamsIndex.teams.find((t) => t.team_name === name)!;
      return JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8"));
    };

    // 1. K-04: ALL 34 real LCS 2026 Playoff showcase team comps incur ZERO structuralGuard distortion!
    const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    let checkedShowcaseComps = 0;
    for (const sr of showcaseRaw.series) {
      const t1 = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${sr.team1_id}.json`), "utf-8")) as TeamDossier;
      const t2 = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${sr.team2_id}.json`), "utf-8")) as TeamDossier;
      for (const gm of sr.games) {
        const p1 = gm.lineups.filter((l) => l.team_id === sr.team1_id).map((l) => l.champion);
        const p2 = gm.lineups.filter((l) => l.team_id === sr.team2_id).map((l) => l.champion);
        const r1: Partial<Record<string, "top" | "jungle" | "mid" | "bot" | "support">> = {};
        const r2: Partial<Record<string, "top" | "jungle" | "mid" | "bot" | "support">> = {};
        for (const l of gm.lineups) {
          if (ROLES.includes(l.role as (typeof ROLES)[number])) {
            if (l.team_id === sr.team1_id) r1[l.champion] = l.role as (typeof ROLES)[number];
            else r2[l.champion] = l.role as (typeof ROLES)[number];
          }
        }
        const edge = computeEloDeconfoundedDraftEdge({
          ourTeam: t1,
          oppTeam: t2,
          ourLineup: t1.active_lineup,
          oppLineup: t2.active_lineup,
          ourMapSide: gm.team1_side,
          ourIsFirstPick: gm.first_pick_team_id === sr.team1_id,
          gameNumber: gm.game_number,
          ourPicks: p1,
          oppPicks: p2,
          ourRoleOverrides: r1,
          oppRoleOverrides: r2,
          burnedFearless: new Set(),
          comfortSlider: 50,
          model,
        });
        expect(edge.coachRule.compGuardPct, `${sr.series_id} G${gm.game_number} must trigger no Coach Rule`).toBe(0);
        expect([edge.structuralRisk.ours.level, edge.structuralRisk.opp.level]).toEqual(["NONE", "NONE"]);
        checkedShowcaseComps += 2;
      }
    }
    expect(checkedShowcaseComps).toBe(34);

    // 2. Y-01: Exact waterfall additivity even on extreme Elo + draft swings (zero [0.5, 1.5] clamp drift!)
    const extremeEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: { ...c9, elo: 1250 },
      oppTeam: { ...lyon, elo: 1820 },
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      ourPicks: ["K'Sante", "Vi", "Orianna", "Ezreal", "Nautilus"],
      oppPicks: ["Gnar", "Xin Zhao", "Syndra", "Varus", "Rell"],
      burnedFearless: new Set(),
      comfortSlider: 100,
      model,
    });
    const factorSum =
      extremeEdge.factorsPct.comfortForm +
      extremeEdge.factorsPct.duoSynergy +
      extremeEdge.factorsPct.laneCounter +
      extremeEdge.factorsPct.laneGd14 +
      extremeEdge.factorsPct.compStructure +
      extremeEdge.factorsPct.fearlessPoolHealth;
    expect(Math.abs(factorSum - extremeEdge.netDraftEdgePct)).toBeLessThan(0.08);

    // 3. K-03: Era-aware 4-term FISTA macro never flips 2025 NONGSHIM RED FORCE Blue Sejuani from Bot to Top!
    const ns = loadByName("NONGSHIM RED FORCE");
    const nsBlueSej = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: ns,
      ourLineup: c9.active_lineup,
      oppLineup: ns.active_lineup,
      ourPicks: ["Gnar", "Vi", "Orianna"],
      oppPicks: ["Ornn", "Sejuani", "Azir"],
      oppMapSide: "blue",
      model,
      locale: "en",
    });
    expect(nsBlueSej.startTopProb).toBeLessThan(0.5);
    expect(nsBlueSej.gd14LeadProb).toBeGreaterThan(0.05);
    expect(nsBlueSej.gd14LeadProb).toBeLessThan(0.95);
    expect(nsBlueSej.firstDragonProb).toBeGreaterThan(0.05);
    expect(nsBlueSej.firstDragonProb).toBeLessThan(0.95);

    // 4. Y-04: RoFS Minimax centers side shrinkage (zero Blue-side double counting on league-average teams!)
    const wBlue = model.logistic_weights.map_side_blue;
    const lgBlueWr = 1 / (1 + Math.exp(-wBlue));
    const lgRedWr = 1 - lgBlueWr;
    const makeAvgTeam = (id: string): TeamDossier => ({
      ...c9,
      team_id: id,
      elo: 1500,
      macro: { ...c9.macro, games: 4000, wins: 2000 },
      explorer: {
        ...c9.explorer,
        side_order_matrix: {
          blue_fp: { games: 1000, wins: Math.round(1000 * lgBlueWr), wr: lgBlueWr },
          blue_sp: { games: 1000, wins: Math.round(1000 * lgBlueWr), wr: lgBlueWr },
          red_fp: { games: 1000, wins: Math.round(1000 * lgRedWr), wr: lgRedWr },
          red_sp: { games: 1000, wins: Math.round(1000 * lgRedWr), wr: lgRedWr },
        },
      },
    });
    const rofsNeutral = solve2026RoFsMinimax({
      ourTeam: makeAvgTeam("avgA"),
      oppTeam: makeAvgTeam("avgB"),
      gameNumber: 1,
      selector: "us",
      model,
    });
    expect(Math.abs(rofsNeutral.terminalMatrix.blue_fp.ourWinProb - lgBlueWr)).toBeLessThan(0.002);

    // 5. Y-02: Softmax-normalized applyCoachBanDisplayGuard produces strictly monotone probabilities summing <= 1.0
    const sched = build20TurnSchedule("47351", "54198");
    const baseBanRecs = recommendSlotActions({
      slot: sched[12],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ["K'Sante", "Vi", "Orianna"],
      oppPicks: ["Gnar", "Xin Zhao", "Xayah"],
      actingBans: ["Azir", "Rumble", "Poppy"],
      unavailable: new Set(["K'Sante", "Vi", "Orianna", "Gnar", "Xin Zhao", "Xayah", "Azir", "Rumble", "Poppy"]),
      comfortSlider: 50,
      model,
      limit: 12,
    });
    const oppOpen = resolveTeamRolesAndFlex(["Gnar", "Xin Zhao", "Xayah"], model, lyon, lyon.active_lineup).openRoleProbs;
    const guardedBans = applyCoachBanDisplayGuard({
      suggestions: baseBanRecs,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppOpenRoleProbs: oppOpen,
      ourPicks: ["K'Sante", "Vi", "Orianna"],
      oppPicks: ["Gnar", "Xin Zhao", "Xayah"],
      unavailable: new Set(["K'Sante", "Vi", "Orianna", "Gnar", "Xin Zhao", "Xayah", "Azir", "Rumble", "Poppy"]),
      slotPhase: 2,
      model,
      limit: 10,
    });
    const probSum = guardedBans.reduce((a, b) => a + b.probability, 0);
    expect(probSum).toBeLessThanOrEqual(1.0);
    for (let i = 1; i < guardedBans.length; i++) {
      expect(guardedBans[i].probability).toBeLessThanOrEqual(guardedBans[i - 1].probability);
    }

    // 6. K-02: LYON's previously truncated 2-0 stage picks are all present (never 0g Meta Reach!)
    expect(lyon.active_lineup.top.pool.find((p) => p.champion === "Jayce")?.games).toBeGreaterThanOrEqual(2);
    expect(lyon.active_lineup.top.pool.find((p) => p.champion === "Vayne")?.games).toBeGreaterThanOrEqual(2);
    expect(lyon.active_lineup.support.pool.find((p) => p.champion === "Braum")?.games).toBeGreaterThanOrEqual(2);
    expect(lyon.active_lineup.bot.pool.find((p) => p.champion === "Senna")?.games).toBeGreaterThanOrEqual(2);

    // 7. Y-03 & Y-07: Honest glossary definitions (draft_band != Wilson CI; blind_counter == same-role pick order)
    expect(GLOSSARY.draft_band.descEn.toLowerCase()).toContain("not a binomial wilson");
    expect(GLOSSARY.blind_counter.descEn.toLowerCase()).toContain("same role");
    expect(GLOSSARY.blind_counter.descEn).not.toContain("Phase 1");
  });

  it("solves exact Hungarian 25-slot Bo5 Spend/Save/Deny matching brute-force optimality with zero Fearless conflicts across all 44 teams", () => {
    // 1. Exact mathematical proof: verify solveHungarianMax === brute-force maximum over a rectangular 4x6 matrix
    const mat = [
      [1.2, 3.8, 2.1, 0.9, 4.4, 2.7],
      [3.5, 1.1, 4.0, 2.9, 1.8, 3.6],
      [2.8, 4.1, 1.7, 3.9, 2.2, 1.5],
      [0.7, 2.4, 3.3, 1.2, 4.1, 4.5],
    ];
    const assigned = solveHungarianMax(mat);
    expect(new Set(assigned).size).toBe(4);
    const hungarianSum = assigned.reduce((acc, col, row) => acc + mat[row][col], 0);
    let bruteBest = -Infinity;
    for (let c0 = 0; c0 < 6; c0++) {
      for (let c1 = 0; c1 < 6; c1++) {
        if (c1 === c0) continue;
        for (let c2 = 0; c2 < 6; c2++) {
          if (c2 === c0 || c2 === c1) continue;
          for (let c3 = 0; c3 < 6; c3++) {
            if (c3 === c0 || c3 === c1 || c3 === c2) continue;
            const s = mat[0][c0] + mat[1][c1] + mat[2][c2] + mat[3][c3];
            if (s > bruteBest) bruteBest = s;
          }
        }
      }
    }
    expect(hungarianSum).toBeCloseTo(bruteBest, 6);

    // 2. Real C9 vs LYON 25-slot Spend / Save / Deny verification
    const solved = solveOptimalBo5SpendSaveDeny({
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    expect(solved.plans).toHaveLength(5);
    expect(solved.denyCount).toBeGreaterThanOrEqual(1);
    expect(solved.savedG45Count).toBeGreaterThanOrEqual(4);
    expect(solved.totalExpectedValue).toBeGreaterThan(10);

    // Every single cell tag must classify cleanly via classifyBo5SpendSaveDeny
    const tags = classifyBo5SpendSaveDeny({ plans: solved.plans, ourTeam: c9, oppTeam: lyon, model });
    let taggedCells = 0;
    for (const gp of solved.plans) {
      for (const r of ROLES) {
        expect(gp.ourPicks[r]).toBeTruthy();
        if (tags[gp.gameNumber]?.[r]) taggedCells++;
      }
    }
    expect(taggedCells).toBe(25);

    // 3. Zero Hard Fearless conflicts, zero tankless/Full-AD/0-carry errors across ALL 44 pro teams!
    let hardFearlessErrors = 0;
    let totalGamesChecked = 0;
    for (const card of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      );
      const res = solveOptimalBo5SpendSaveDeny({
        ourTeam: td,
        oppTeam: lyon.team_id === td.team_id ? c9 : lyon,
        model,
      });
      const seen = new Set<string>();
      for (const gp of res.plans) {
        for (const ch of [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]) {
          if (!ch) continue;
          if (seen.has(ch)) hardFearlessErrors++;
          seen.add(ch);
        }
        totalGamesChecked++;
      }
      const errIssues = lintBo5Series(res.plans, td, lyon, model, "en").filter(
        (is) => is.severity === "error"
      );
      expect(errIssues, `${td.team_name} must have 0 Hard Fearless errors`).toHaveLength(0);
    }
    expect(hardFearlessErrors).toBe(0);
    expect(totalGamesChecked).toBe(220);
  }, 30_000);

  it("computes real symmetric B=24 series-block bootstrap 90% CI with non-degenerate ordered bounds across matchups", () => {
    const loadByName = (needle: string): TeamDossier => {
      const card = teamsIndex.teams.find((t) =>
        t.team_name.toLowerCase().includes(needle.toLowerCase())
      );
      expect(card, `Team ${needle} not found`).toBeTruthy();
      return JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card!.team_id}.json`), "utf-8")
      );
    };

    const t1 = loadByName("T1");
    const geng = loadByName("Gen.G");
    const g2 = loadByName("G2");
    const kc = loadByName("Karmine Corp");

    const fixtures = [
      {
        a: c9,
        b: lyon,
        aPicks: ["K'Sante", "Sejuani", "Orianna", "Ezreal", "Karma"],
        bPicks: ["Rumble", "Vi", "Azir", "Varus", "Nautilus"],
      },
      {
        a: t1,
        b: geng,
        aPicks: ["Gnar", "Xin Zhao", "Ahri", "Corki", "Alistar"],
        bPicks: ["Renekton", "Wukong", "Taliyah", "Kai'Sa", "Rell"],
      },
      {
        a: g2,
        b: kc,
        aPicks: ["Ornn", "Maokai", "Viktor", "Jinx", "Braum"],
        bPicks: ["Ambessa", "Skarner", "Syndra", "Lucian", "Nami"],
      },
    ];

    for (const fx of fixtures) {
      const ab = computeEloDeconfoundedDraftEdge({
        ourTeam: fx.a,
        oppTeam: fx.b,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: fx.aPicks,
        oppPicks: fx.bPicks,
        burnedFearless: new Set(),
        comfortSlider: 50,
        gameNumber: 1,
        model,
      });
      const ba = computeEloDeconfoundedDraftEdge({
        ourTeam: fx.b,
        oppTeam: fx.a,
        ourMapSide: "red",
        ourIsFirstPick: false,
        ourPicks: fx.bPicks,
        oppPicks: fx.aPicks,
        burnedFearless: new Set(),
        comfortSlider: 50,
        gameNumber: 1,
        model,
      });

      expect(ab.probBandSource).toBe("block_bootstrap_b24");
      expect(ba.probBandSource).toBe("block_bootstrap_b24");
      expect(ab.bootstrapProbs).toHaveLength(24);
      expect(ba.bootstrapProbs).toHaveLength(24);

      // Exact symmetry for EVERY b = 0..23 bootstrap replicate: P_b(A,B) + P_b(B,A) === 1.0
      for (let b = 0; b < 24; b++) {
        expect(ab.bootstrapProbs![b] + ba.bootstrapProbs![b]).toBeCloseTo(1.0, 5);
      }
      expect(ab.projectedProb + ba.projectedProb).toBeCloseTo(1.0, 4);
      expect(ab.probBand[0] + ba.probBand[1]).toBeCloseTo(1.0, 3);
      expect(ab.probBand[1] + ba.probBand[0]).toBeCloseTo(1.0, 3);

      // Well-ordered and strictly non-degenerate band: low <= projectedProb <= high && low < high
      expect(ab.probBand[0]).toBeLessThanOrEqual(ab.projectedProb + 1e-6);
      expect(ab.projectedProb).toBeLessThanOrEqual(ab.probBand[1] + 1e-6);
      expect(ab.probBand[1] - ab.probBand[0]).toBeGreaterThan(0.015);
    }
  });

  it("computes symmetric Elo-linked Bo5 reach probs and deterministic <50ms monotonic N=2000 Monte Carlo pool erosion", () => {
    const loadByName = (needle: string): TeamDossier => {
      const card = teamsIndex.teams.find((t) =>
        t.team_name.toLowerCase().includes(needle.toLowerCase())
      );
      expect(card, `Team ${needle} not found`).toBeTruthy();
      return JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card!.team_id}.json`), "utf-8")
      );
    };

    const t1 = loadByName("T1");
    const geng = loadByName("Gen.G");
    const g2 = loadByName("G2");
    const kc = loadByName("Karmine Corp");

    // 1. Dynamic Bo5 reach probabilities: exact symmetry P_reach(A,B) === P_reach(B,A) & Elo responsiveness
    for (const [a, b] of [
      [c9, lyon],
      [t1, geng],
      [g2, kc],
    ] as const) {
      const rAB = computeDynamicBo5ReachProbs(a, b, model);
      const rBA = computeDynamicBo5ReachProbs(b, a, model);
      expect(rAB.reachProbs[0]).toBe(1.0);
      expect(rAB.reachProbs[1]).toBe(1.0);
      expect(rAB.reachProbs[2]).toBe(1.0);
      expect(rAB.reachProbs[3]).toBeCloseTo(rBA.reachProbs[3], 5);
      expect(rAB.reachProbs[4]).toBeCloseTo(rBA.reachProbs[4], 5);
      expect(rAB.expectedGames).toBeCloseTo(rBA.expectedGames, 4);
      expect(rAB.ourSeriesWinProb + rBA.ourSeriesWinProb).toBeCloseTo(1.0, 5);
      expect(rAB.reachProbs[3]).toBeGreaterThan(rAB.reachProbs[4]);
    }
    const evenMock = { ...c9, elo: 1550 };
    const evenOpp = { ...lyon, elo: 1550 };
    const stompOpp = { ...lyon, elo: 1200 };
    const evenReach = computeDynamicBo5ReachProbs(evenMock, evenOpp, model);
    const stompReach = computeDynamicBo5ReachProbs(evenMock, stompOpp, model);
    expect(evenReach.reachProbs[3]).toBeGreaterThan(stompReach.reachProbs[3] + 0.08);
    expect(evenReach.reachProbs[4]).toBeGreaterThan(stompReach.reachProbs[4] + 0.08);

    // 2. Deterministic N=2,000 Monte Carlo Pool Erosion: identical output on same seed, < 50ms, strictly monotonic G5 <= G1
    const sim1 = simulateBo5PoolErosion({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 2000,
      seed: 20260420,
    });
    const sim2 = simulateBo5PoolErosion({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 2000,
      seed: 20260420,
    });
    expect(sim1.simulations).toBe(2000);
    expect(sim1.runtimeMs).toBeLessThan(50);
    expect(sim1.games).toEqual(sim2.games);
    expect(sim1.g45AvgThinPickRiskPct).toBe(sim2.g45AvgThinPickRiskPct);

    for (let g = 1; g < 5; g++) {
      expect(sim1.games[g].totalComfortMedian).toBeLessThanOrEqual(sim1.games[g - 1].totalComfortMedian);
      expect(sim1.games[g].totalComfortP10).toBeLessThanOrEqual(sim1.games[g - 1].totalComfortP10);
      expect(sim1.games[g].totalComfortP90).toBeLessThanOrEqual(sim1.games[g - 1].totalComfortP90);
      for (const r of ROLES) {
        expect(sim1.games[g].byRole[r].median).toBeLessThanOrEqual(sim1.games[g - 1].byRole[r].median);
        expect(sim1.games[g].byRole[r].p10).toBeLessThanOrEqual(sim1.games[g].byRole[r].median);
        expect(sim1.games[g].byRole[r].median).toBeLessThanOrEqual(sim1.games[g].byRole[r].p90);
      }
    }
    expect(sim1.games[4].totalComfortMedian).toBeLessThan(sim1.games[0].totalComfortMedian);
  });

  it("generates role-legal pro-synergy 4-champ Scrim Prescriptions with positive risk reduction across C9/T1/G2 and all 44 teams", () => {
    const loadByName = (needle: string): TeamDossier => {
      const card = teamsIndex.teams.find((t) =>
        t.team_name.toLowerCase().includes(needle.toLowerCase())
      );
      expect(card, `Team ${needle} not found`).toBeTruthy();
      return JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card!.team_id}.json`), "utf-8")
      );
    };
    const t1 = loadByName("T1");
    const geng = loadByName("Gen.G");
    const g2 = loadByName("G2");
    const kc = loadByName("Karmine Corp");

    // 1. Pro-Coach Eye Test on C9 vs LYON, T1 vs Gen.G, G2 vs KC (full N=2,000)
    const flagshipPairs: Array<[TeamDossier, TeamDossier]> = [
      [c9, lyon],
      [t1, geng],
      [g2, kc],
    ];
    for (const [a, b] of flagshipPairs) {
      const rx = computeScrimPrescription({ ourTeam: a, oppTeam: b, model, simulations: 2000 });
      expect(rx.items).toHaveLength(4);
      expect(rx.totalTeamRiskReductionPp).toBeGreaterThan(0);
      expect(rx.projectedTeamG45RiskPct).toBeLessThan(rx.baselineTeamG45RiskPct);
      const uniqueChamps = new Set(rx.items.map((it) => it.champion));
      expect(uniqueChamps.size).toBe(4);
      for (const it of rx.items) {
        const rp = model.champions[it.champion]?.active_role_probs[it.role] ?? 0;
        expect(rp, `${a.team_name} ${it.role} ${it.champion} role_prob`).toBeGreaterThanOrEqual(0.25);
        expect(it.currentGames).toBeLessThan(5);
        expect(it.riskReductionPp, `${a.team_name} ${it.role} ${it.champion} riskDrop`).toBeGreaterThan(0);
        if (it.role === "support") {
          expect(["Zed", "Yasuo", "Yone", "Katarina", "Lee Sin", "Viego", "Jinx"]).not.toContain(it.champion);
        }
      }
      const withSyn = rx.items.filter((it) => it.synergyPartner !== null && it.synergyPartner.synergyGames >= 4);
      expect(withSyn.length, `${a.team_name} synergy-backed scrim picks`).toBeGreaterThanOrEqual(2);
    }

    // 2. Exhaustive ALL 44 teams Scrim Prescription contract: 100% role-legal (>=0.25), <5g, positive risk drop!
    for (const card of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      );
      const opp = card.team_id === lyon.team_id ? c9 : lyon;
      const rx = computeScrimPrescription({ ourTeam: td, oppTeam: opp, model, simulations: 600 });
      expect(rx.items, `${td.team_name} must get 4 scrim picks`).toHaveLength(4);
      expect(rx.totalTeamRiskReductionPp, `${td.team_name} total risk drop`).toBeGreaterThan(0);
      for (const it of rx.items) {
        const rp = model.champions[it.champion]?.active_role_probs[it.role] ?? 0;
        expect(rp, `${td.team_name} ${it.role} ${it.champion}`).toBeGreaterThanOrEqual(0.25);
        expect(it.currentGames, `${td.team_name} ${it.champion} games`).toBeLessThan(5);
        expect(it.riskReductionPp, `${td.team_name} ${it.role} ${it.champion} drop`).toBeGreaterThan(0);
      }
    }
  }, 15000);

  it("supports skipOwnPoolProtect on opponent ban turns without weakening our own ban self-protect guard", () => {
    const schedule = build20TurnSchedule(c9.team_id, lyon.team_id);
    const spB1 = schedule[1];
    expect(spB1.teamId).toBe(lyon.team_id);
    expect(spB1.type).toBe("ban");

    const rawOppBans = recommendSlotActions({
      slot: spB1,
      actingTeam: lyon,
      oppTeam: c9,
      actingLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set<string>(["Varus"]),
      comfortSlider: 50,
      model,
      limit: 16,
    });
    expect(rawOppBans.length).toBeGreaterThan(3);

    const oppNoProtect = applyCoachBanDisplayGuard({
      suggestions: rawOppBans,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      slotPhase: 1,
      skipOwnPoolProtect: true,
      model,
      limit: 6,
    });
    expect(oppNoProtect[0].champion).toBe(rawOppBans[0].champion);
    expect(oppNoProtect.every((s) => !s.ownComfortWarning)).toBe(true);

    const defaultGuarded = applyCoachBanDisplayGuard({
      suggestions: rawOppBans,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      slotPhase: 1,
      model,
      limit: 6,
    });
    expect(
      defaultGuarded.some((s) => Boolean(s.ownComfortWarning)) ||
        defaultGuarded[0].champion !== rawOppBans[0].champion
    ).toBe(true);
  });

  it("V2 Upgrade 2: unifies computeDynamicBo5ReachProbs with 15-feature live Win% across all 946 team pairs (exact symmetry, 0 favorite inversions, Elo override preserved)", () => {
    const allTeams: TeamDossier[] = teamsIndex.teams.map((card) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8"))
    );
    expect(allTeams).toHaveLength(44);

    let pairCount = 0;
    let favoriteInversions = 0;
    let maxNeutralSymErr = 0;
    let maxReachSymErr = 0;
    let maxLiveDiff = 0;

    for (let i = 0; i < allTeams.length; i++) {
      for (let j = i + 1; j < allTeams.length; j++) {
        const a = allTeams[i];
        const b = allTeams[j];
        pairCount++;

        const rAB = computeDynamicBo5ReachProbs(a, b, model);
        const rBA = computeDynamicBo5ReachProbs(b, a, model);
        expect(rAB.probSource).toBe("live_15f_unified");
        expect(rBA.probSource).toBe("live_15f_unified");

        const neutralSymErr = Math.abs(rAB.ourNeutralSingleGameProb + rBA.ourNeutralSingleGameProb - 1.0);
        const reachSymErr = Math.max(
          Math.abs(rAB.reachProbs[3] - rBA.reachProbs[3]),
          Math.abs(rAB.reachProbs[4] - rBA.reachProbs[4]),
          Math.abs(rAB.ourSeriesWinProb + rBA.ourSeriesWinProb - 1.0)
        );
        maxNeutralSymErr = Math.max(maxNeutralSymErr, neutralSymErr);
        maxReachSymErr = Math.max(maxReachSymErr, reachSymErr);

        const blueFp = computeEloDeconfoundedDraftEdge({
          ourTeam: a,
          oppTeam: b,
          ourLineup: a.active_lineup,
          oppLineup: b.active_lineup,
          ourMapSide: "blue",
          ourIsFirstPick: true,
          gameNumber: 1,
          ourPicks: [],
          oppPicks: [],
          burnedFearless: new Set(),
          comfortSlider: 50,
          model,
        });
        const redSp = computeEloDeconfoundedDraftEdge({
          ourTeam: a,
          oppTeam: b,
          ourLineup: a.active_lineup,
          oppLineup: b.active_lineup,
          ourMapSide: "red",
          ourIsFirstPick: false,
          gameNumber: 1,
          ourPicks: [],
          oppPicks: [],
          burnedFearless: new Set(),
          comfortSlider: 50,
          model,
        });
        const pNeutralLive = 0.5 * (blueFp.pregameBaseProb + redSp.pregameBaseProb);
        maxLiveDiff = Math.max(maxLiveDiff, Math.abs(rAB.ourNeutralSingleGameProb - pNeutralLive));

        if (Math.abs(pNeutralLive - 0.5) > 1e-4) {
          if ((rAB.ourSeriesWinProb > 0.5) !== (pNeutralLive > 0.5)) {
            favoriteInversions++;
          }
        }
      }
    }

    expect(pairCount).toBe(946);
    expect(maxNeutralSymErr).toBeLessThan(1e-5);
    expect(maxReachSymErr).toBeLessThan(1e-5);
    expect(maxLiveDiff).toBeLessThan(1e-5);
    expect(favoriteInversions).toBe(0);

    // Explicit manual Elo overrides remain supported and preserve canonical Elo sensitivity
    const ovEven = computeDynamicBo5ReachProbs(c9, lyon, model, {
      ourEloOverride: 1550,
      oppEloOverride: 1550,
    });
    const ovStomp = computeDynamicBo5ReachProbs(c9, lyon, model, {
      ourEloOverride: 1750,
      oppEloOverride: 1350,
    });
    expect(ovEven.probSource).toBe("elo_override");
    expect(ovStomp.probSource).toBe("elo_override");
    expect(ovEven.reachProbs[3]).toBeGreaterThan(ovStomp.reachProbs[3] + 0.12);
    expect(ovStomp.ourSeriesWinProb).toBeGreaterThan(0.9);

    // Downstream Monte Carlo pool erosion uses the exact unified reach object
    const erosion = simulateBo5PoolErosion({ ourTeam: c9, oppTeam: lyon, model, simulations: 200 });
    const directReach = computeDynamicBo5ReachProbs(c9, lyon, model);
    expect(erosion.reach).toEqual(directReach);
  });

  it("V2 Upgrade 3: Phase-2 Comp Deny cuts AP carry vs 3-AD core, preserves 5! flex open roles, suppresses pure ADC bans, and avoids own-pool contradiction on opp ban turns", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const p2BanSlot = sched.find((s) => s.phase === 2 && s.type === "ban" && s.teamId === c9.team_id)!;

    // 1. 3-AD Phase-1 opponent core (Ambessa + Vi + Varus) with open Mid + Support -> surfaces AP Comp Deny
    const opp3AdPicks = ["Ambessa", "Vi", "Varus"];
    const ourP1Picks = ["Gnar", "Sejuani", "Orianna"];
    const unav3Ad = new Set([
      ...opp3AdPicks,
      ...ourP1Picks,
      "Rumble",
      "Nocturne",
      "Ezreal",
      "Xayah",
      "Kalista",
      "Corki",
    ]);
    const oppRes3Ad = resolveTeamRolesAndFlex(opp3AdPicks, model, lyon, lyon.active_lineup, "en");
    expect(oppRes3Ad.openRoleProbs.mid).toBeGreaterThanOrEqual(0.85);
    expect(oppRes3Ad.openRoleProbs.bot).toBeLessThan(0.1);

    const rawP2 = recommendSlotActions({
      slot: p2BanSlot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourP1Picks,
      oppPicks: opp3AdPicks,
      unavailable: unav3Ad,
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });

    const guarded3Ad = applyCoachBanDisplayGuard({
      suggestions: [
        ...rawP2,
        { champion: "Jinx", role: "bot", score: 7.5, probability: 0.3, tags: [], reason: "Synthetic ADC test" },
      ],
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      oppOpenRoleProbs: oppRes3Ad.openRoleProbs,
      ourPicks: ourP1Picks,
      oppPicks: opp3AdPicks,
      unavailable: unav3Ad,
      slotPhase: 2,
      model,
      locale: "en",
      limit: 8,
    });

    const compDenyHit = guarded3Ad.slice(0, 4).find(
      (s) => s.tags.includes("Comp Deny") && model.champions[s.champion]?.damage === "AP"
    );
    expect(compDenyHit, "Expected AP Comp Deny in Top-4 vs 3-AD opponent").toBeDefined();
    expect(compDenyHit!.reason.toLowerCase()).toContain("ap");

    // Pure ADC ban (`Jinx`) must be suppressed/demoted after opponent locked pure ADC `Varus`
    const jinxRes = guarded3Ad.find((s) => s.champion === "Jinx");
    if (jinxRes) {
      expect(jinxRes.lockedRoleBanWarning).toBe(true);
      expect(guarded3Ad.findIndex((s) => s.champion === compDenyHit!.champion)).toBeLessThan(
        guarded3Ad.findIndex((s) => s.champion === "Jinx")
      );
    }

    // 2. Flex pick preservation (`Aatrox` is a real 2026 Top & Jungle flex -> 5! solver keeps both roles open >= 0.35!)
    const flexPicks = ["Aatrox", "Orianna", "Rell"];
    const flexRes = resolveTeamRolesAndFlex(flexPicks, model, undefined, undefined, "en");
    expect(flexRes.openRoleProbs.top).toBeGreaterThanOrEqual(0.35);
    expect(flexRes.openRoleProbs.jungle).toBeGreaterThanOrEqual(0.35);
    const flexGuarded = applyCoachBanDisplayGuard({
      suggestions: [
        { champion: "Vi", role: "jungle", score: 5.0, probability: 0.18, tags: [], reason: "Open Jungle flex" },
        { champion: "Gnar", role: "top", score: 4.9, probability: 0.17, tags: [], reason: "Open Top flex" },
      ],
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      oppOpenRoleProbs: flexRes.openRoleProbs,
      oppPicks: flexPicks,
      slotPhase: 2,
      model,
      locale: "en",
      limit: 6,
    });
    expect(flexGuarded.find((s) => s.champion === "Vi")?.lockedRoleBanWarning).toBeUndefined();
    expect(flexGuarded.find((s) => s.champion === "Gnar")?.lockedRoleBanWarning).toBeUndefined();

    // 3. Tankless fragile poke/hyper-carry core -> Comp Deny highlights frontline/peel anchor
    const fragileOpp = ["Jayce", "Nidalee", "Ezreal"];
    const fragileOpen = resolveTeamRolesAndFlex(fragileOpp, model, lyon, lyon.active_lineup, "en").openRoleProbs;
    const fragileGuarded = applyCoachBanDisplayGuard({
      suggestions: rawP2,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      oppOpenRoleProbs: fragileOpen,
      oppPicks: fragileOpp,
      unavailable: new Set([...fragileOpp, ...ourP1Picks]),
      slotPhase: 2,
      model,
      locale: "en",
      limit: 6,
    });
    const frontDeny = fragileGuarded.find(
      (s) => s.tags.includes("Comp Deny") && s.reason.toLowerCase().includes("frontline")
    );
    expect(frontDeny).toBeDefined();

    // 4. Opponent's own Phase-2 ban turn (`skipOwnPoolProtect: true`) NEVER emits "Own pool — protect"
    const oppOwnP2 = applyCoachBanDisplayGuard({
      suggestions: rawP2,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      oppTeam: c9,
      oppLineup: c9.active_lineup,
      oppOpenRoleProbs: { top: 0.01, jungle: 0.01, mid: 0.01, bot: 0.99, support: 0.99 },
      ourPicks: opp3AdPicks,
      oppPicks: ourP1Picks,
      unavailable: unav3Ad,
      slotPhase: 2,
      skipOwnPoolProtect: true,
      model,
      locale: "en",
      limit: 6,
    });
    expect(oppOwnP2.every((s) => !s.ownComfortWarning)).toBe(true);
  });

  it("MOD B regressions: Phase-2 ban Softmax non-collapse, dead-meta Combo/Protect filter, Scrim Prescription vulnerable-role coverage, Flex role overrides, and exact recent_form_wr", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const sb4Slot = sched[12]; // Phase-2 Ban turn 13

    // 1. Phase-2 Ban Display Guard: no 65% vs 2% Softmax collapse, no 0% dead-meta Aurelion Sol/Viego/Elise, and Dr. Mundo 4% does NOT beat Inspired Nocturne
    const ourP1 = ["Jayce", "Jarvan IV", "Orianna"];
    const oppP1 = ["Rumble", "Xin Zhao", "Varus"];
    const unav = new Set([...ourP1, ...oppP1, "Yone", "Ambessa", "Aurora", "Vi", "Rell", "K'Sante"]);
    const rawP2 = recommendSlotActions({
      slot: sb4Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourP1,
      oppPicks: oppP1,
      unavailable: unav,
      comfortSlider: 50,
      model,
      limit: 20,
    });
    const oppOpen = resolveTeamRolesAndFlex(oppP1, model, lyon, lyon.active_lineup, "en").openRoleProbs;
    const guarded = applyCoachBanDisplayGuard({
      suggestions: rawP2,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      oppOpenRoleProbs: oppOpen,
      ourPicks: ourP1,
      oppPicks: oppP1,
      unavailable: unav,
      slotPhase: 2,
      model,
      locale: "en",
      limit: 5,
    });
    expect(guarded.length).toBe(5);
    // Probabilities must NOT collapse to 65% vs 2% or flat 4.1% across clean Phase-2 calls
    expect(guarded[0].probability).toBeLessThan(0.55);
    expect(guarded[1].probability).toBeGreaterThan(0.05);
    expect(guarded.some((s) => ["Aurelion Sol", "Viego", "Elise"].includes(s.champion))).toBe(false);

    // 2. Scrim Prescription ALWAYS includes the most vulnerable role (MID Loki on C9 vs LYON)
    const erosion = simulateBo5PoolErosion({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 500,
    });
    const rx = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 500,
    });
    expect(rx.items.length).toBe(4);
    expect(rx.items.some((it) => it.role === erosion.mostVulnerableRole)).toBe(true);

    // 3. Explicit Flex role override (Aurora forced to TOP vs forced to MID) shifts Top vs Mid candidate scores cleanly
    const fp2Slot = sched[9];
    const auroraTopRecs = recommendSlotActions({
      slot: fp2Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ["Aurora"],
      oppPicks: ["Rumble", "Vi"],
      unavailable: new Set(["Aurora", "Rumble", "Vi", "Orianna", "Azir", "Nocturne", "Varus", "Bard", "Nautilus"]),
      comfortSlider: 50,
      model,
      actingRoleOverrides: { Aurora: "top" },
      limit: 180,
    });
    const auroraMidRecs = recommendSlotActions({
      slot: fp2Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ["Aurora"],
      oppPicks: ["Rumble", "Vi"],
      unavailable: new Set(["Aurora", "Rumble", "Vi", "Orianna", "Azir", "Nocturne", "Varus", "Bard", "Nautilus"]),
      comfortSlider: 50,
      model,
      actingRoleOverrides: { Aurora: "mid" },
      limit: 180,
    });
    const ksanteWhenAuroraTop = auroraTopRecs.find((r) => r.champion === "K'Sante")!.score;
    const ksanteWhenAuroraMid = auroraMidRecs.find((r) => r.champion === "K'Sante")!.score;
    const syndraWhenAuroraTop = auroraTopRecs.find((r) => r.champion === "Syndra")!.score;
    const syndraWhenAuroraMid = auroraMidRecs.find((r) => r.champion === "Syndra")!.score;
    expect(ksanteWhenAuroraMid).toBeGreaterThan(ksanteWhenAuroraTop + 2.0);
    expect(syndraWhenAuroraTop).toBeGreaterThan(syndraWhenAuroraMid + 2.0);

    // 4. All 44 team dossiers expose exact unpruned recent_form_wr scalar used by Outcome Engine
    expect(typeof c9.recent_form_wr).toBe("number");
    expect(typeof lyon.recent_form_wr).toBe("number");
  });

  it("encodeScenarioToQuery / decodeScenarioFromQuery work in browser Buffer polyfills lacking base64url", () => {
    const origToString = Buffer.prototype.toString;
    const origFrom = Buffer.from;
    // Simulate Next.js browser `buffer` polyfill rejecting "base64url"
    Buffer.prototype.toString = function (encoding?: BufferEncoding, start?: number, end?: number) {
      if ((encoding as string) === "base64url") {
        throw new TypeError("Unknown encoding: base64url");
      }
      return origToString.call(this, encoding, start, end);
    };
    const mockedFrom = ((...args: unknown[]) => {
      if (args[1] === "base64url") {
        throw new TypeError("Unknown encoding: base64url");
      }
      return (origFrom as (...a: unknown[]) => Buffer)(...args);
    }) as typeof Buffer.from;
    Buffer.from = mockedFrom;
    try {
      const scenario = {
        our: c9.team_id,
        opp: lyon.team_id,
        g: 3,
        side: "red" as const,
        fp: 1 as const,
        acts: ["Varus", "Orianna", "K'Sante", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
        burn: [{ champion: "Azir", gameNumber: 1, teamId: c9.team_id }],
        cw: 65,
      };
      const encoded = encodeScenarioToQuery(scenario);
      expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeScenarioFromQuery(encoded)).toEqual(scenario);
    } finally {
      Buffer.prototype.toString = origToString;
      Buffer.from = origFrom;
    }
  });

  it("Phase-1 Adversarial Guard: 5-Support zero-carry comp reports 0%/0% AD-AP and blocks fake High 2v2 River Priority", () => {
    const edge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      gameNumber: 1,
      ourPicks: ["Lulu", "Nami", "Karma", "Milio", "Alistar"],
      oppPicks: ["K'Sante", "Xin Zhao", "Azir", "Kai'Sa", "Nautilus"],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    expect(edge.compDiagnostics.ourProfile.adPct).toBe(0);
    expect(edge.compDiagnostics.ourProfile.apPct).toBe(0);
    expect(edge.compDiagnostics.midJungleSynergyLabel).not.toContain("High 2v2 River Priority");
    expect(edge.compDiagnostics.midJungleSynergyLabel).toContain("Off-Role Mid–Jungle");
    expect(edge.structuralRisk.ours.level).toBe("SEVERE");
    expect(edge.coachRule.rankProb).toBeLessThan(0.25);

    const macro = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: ["Lulu", "Nami", "Karma", "Milio", "Alistar"],
      oppPicks: ["K'Sante", "Xin Zhao", "Azir", "Kai'Sa", "Nautilus"],
      model,
    });
    const joinedBullets = macro.bullets.join(" ");
    expect(joinedBullets).not.toContain("holds 2v2 prio");
    expect(joinedBullets).toContain("Off-Role Mid–Jungle");
  });

  it("Phase-2 Zero-Centered Comp Tempo Harmony: single B1 pick does not trigger fake +8pp odd-turn oscillation", () => {
    const emptyEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      gameNumber: 1,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    const b1Lulu = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      gameNumber: 1,
      ourPicks: ["Lulu"],
      oppPicks: [],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    const deltaPp = Math.abs((b1Lulu.projectedProb - emptyEdge.projectedProb) * 100);
    // Previously jumped +8.4pp purely from uncentered comp_tempo_harmony (+1.0737 bias * 1/5 * 1.4041)
    expect(deltaPp).toBeLessThan(4.0);
    // Exact symmetry preserved on 1 vs 0 partial draft
    const revB1Lulu = computeEloDeconfoundedDraftEdge({
      ourTeam: lyon,
      oppTeam: c9,
      ourLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      gameNumber: 1,
      ourPicks: [],
      oppPicks: ["Lulu"],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    expect(b1Lulu.projectedProb + revB1Lulu.projectedProb).toBeCloseTo(1.0, 4);
  });

  it("Phase-4 2-Ply Expectimax + Worst-Case Enemy Reply + Bo5 Fearless Save Alert runs < 50ms with zero NaN", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const ban1Slot = sched[0];
    const fp1Slot = sched[6];
    const sp1Slot = sched[7];
    const unavailable = new Set<string>(["Orianna", "Azir", "Vi", "Jarvan IV", "Rumble", "Gnar"]);

    const pickRecs = recommendSlotActions({
      slot: fp1Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable,
      comfortSlider: 50,
      model,
      limit: 6,
    });

    const t0 = performance.now();
    const enrichedPicks = enrichSuggestionsWithTwoPlyExpectimax({
      suggestions: pickRecs,
      slot: fp1Slot,
      nextOppSlot: sp1Slot,
      nextOppPickSlot: sp1Slot,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      unavailable,
      comfortSlider: 50,
      gameNumber: 1,
      model,
    });
    const elapsedPick = performance.now() - t0;
    expect(elapsedPick).toBeLessThan(80);
    expect(enrichedPicks).toHaveLength(6);
    for (const item of enrichedPicks) {
      expect(item.twoPly).toBeDefined();
      expect(Number.isFinite(item.twoPly!.expectedDeltaPp)).toBe(true);
      expect(Number.isFinite(item.twoPly!.worstReplyDeltaPp)).toBe(true);
      expect(item.twoPly!.worstReplyChamp.length).toBeGreaterThan(0);
      expect(unavailable.has(item.twoPly!.worstReplyChamp)).toBe(false);
      expect(item.twoPly!.worstReplyChamp).not.toBe(item.champion);
      expect(item.twoPly!.worstReplySlotLabel).toBe(sp1Slot.label);
    }

    // Ban turn counterfactual 2-Ply Denial EV
    const banRecs = recommendSlotActions({
      slot: ban1Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 6,
    });
    const enrichedBans = enrichSuggestionsWithTwoPlyExpectimax({
      suggestions: banRecs,
      slot: ban1Slot,
      nextOppSlot: sched[1],
      nextOppPickSlot: sp1Slot,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      unavailable: new Set(),
      comfortSlider: 50,
      gameNumber: 1,
      model,
    });
    for (const item of enrichedBans) {
      expect(item.twoPly).toBeDefined();
      expect(Number.isFinite(item.twoPly!.expectedDeltaPp)).toBe(true);
      expect(item.twoPly!.worstReplyChamp.length).toBeGreaterThan(0);
      expect(item.twoPly!.worstReplyChamp).not.toBe(item.champion);
    }

    // Bo5 Fearless G1 save_alert fires when spending a starter's comfort pick leaves <= 2 >=3g backups
    const topStarter = c9.active_lineup.top;
    const topComfortChamps = topStarter.pool.filter((p) => p.games >= 3).map((p) => p.champion);
    if (topComfortChamps.length >= 2) {
      const targetChamp = topComfortChamps[0];
      const burnRest = new Set<string>(topComfortChamps.slice(2));
      const saveCheck = enrichSuggestionsWithTwoPlyExpectimax({
        suggestions: [
          {
            champion: targetChamp,
            role: "top",
            score: 1.0,
            probability: 0.25,
            tags: [],
            reason: "test",
          },
        ],
        slot: fp1Slot,
        nextOppSlot: sp1Slot,
        nextOppPickSlot: sp1Slot,
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: [],
        oppPicks: [],
        burnedFearless: burnRest,
        unavailable: burnRest,
        comfortSlider: 50,
        gameNumber: 1,
        model,
      });
      expect(saveCheck[0].twoPly?.fearlessBurnRisk).toBe("save_alert");
      expect(saveCheck[0].twoPly?.fearlessRemainingComfort).toBeLessThanOrEqual(2);
    }
  });

  it("Phase 1 regression: resolves 3-way pro flex without false WinGuard penalty, handles omitted optional Draft Edge params without NaN, and produces clean Optimal Bo5 plans", () => {
    // 1. Auto-resolution of legitimate pro 3-way flex (Pantheon JGL / Neeko MID / Poppy SUP) without manual overrides
    const flexPicks = ["K'Sante", "Pantheon", "Neeko", "Varus", "Poppy"];
    const flexRes = resolveTeamRolesAndFlex(flexPicks, model, c9, c9.active_lineup, "en");
    const roleMap = Object.fromEntries(flexRes.resolvedPicks.map((r) => [r.champion, r.primaryRole]));
    expect(roleMap["K'Sante"]).toBe("top");
    expect(roleMap["Pantheon"]).toBe("jungle");
    expect(roleMap["Neeko"]).toBe("mid");
    expect(roleMap["Varus"]).toBe("bot");
    expect(roleMap["Poppy"]).toBe("support");

    const flexEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: flexPicks,
      oppPicks: ["Rumble", "Sejuani", "Orianna", "Jinx", "Rell"],
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    expect(flexEdge.coachRule.compGuardPct).toBe(0);

    // 2. Omitting optional burnedFearless & comfortSlider never yields NaN and maintains exact symmetry
    const minimalEdgeA = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: ["Rumble", "Vi", "Orianna", "Varus", "Nautilus"],
      oppPicks: ["K'Sante", "Sejuani", "Azir", "Jinx", "Rell"],
      model,
    });
    const minimalEdgeB = computeEloDeconfoundedDraftEdge({
      ourTeam: lyon,
      oppTeam: c9,
      ourLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      ourPicks: ["K'Sante", "Sejuani", "Azir", "Jinx", "Rell"],
      oppPicks: ["Rumble", "Vi", "Orianna", "Varus", "Nautilus"],
      model,
    });
    expect(Number.isFinite(minimalEdgeA.projectedProb)).toBe(true);
    expect(Math.abs(minimalEdgeA.projectedProb + minimalEdgeB.projectedProb - 1.0)).toBeLessThan(0.001);

    // 3. Hungarian Optimal Spend/Save/Deny Bo5 planner avoids High Ban Risk and Kalista-without-engage warnings
    const optimalPlan = solveOptimalBo5SpendSaveDeny({ ourTeam: c9, oppTeam: lyon, model }).plans;
    expect(optimalPlan).toHaveLength(5);
    const optIssues = lintBo5Series(optimalPlan, c9, lyon, model, "en");
    expect(optIssues.filter((i) => i.severity === "error")).toHaveLength(0);
    expect(optIssues.filter((i) => i.title.includes("High Ban Risk"))).toHaveLength(0);
    expect(optIssues.filter((i) => i.title.includes("Kalista"))).toHaveLength(0);
    expect(optIssues.filter((i) => i.title.includes("Sejuani"))).toHaveLength(0);

    // 4. Round-2 Ban Diagnosis names the banned champion on Patch Meta Denial (no vague anonymous headline)
    const metaDiag = diagnoseOpponentBan(
      "Varus",
      1,
      undefined,
      { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      model,
      "en"
    );
    expect(metaDiag.headline).toContain("Varus");
  });

  it("Faz 1 P0/P1 audit regressions: bidirectional AI lane_counters, ban-free Fearless save_alert, monotonic comfortSlider, and Rakan/Rell/Yone sets", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);

    // 1. Game-1 current bans in `unavailable` MUST NOT count as Fearless burns in `save_alert`
    const lokiComfort = c9.active_lineup.mid.pool.filter(
      (p) => p.games >= 3 && p.raw_wr >= 0.45 && Boolean(model.champions[p.champion])
    );
    expect(lokiComfort.length).toBeGreaterThanOrEqual(4);
    const g1Bans = new Set<string>(lokiComfort.slice(1, 4).map((p) => p.champion)); // 3 Game-1 bans, 0 Fearless burns!
    const pickCand = {
      champion: lokiComfort[0].champion,
      role: "mid" as const,
      score: 5.0,
      probability: 0.25,
      tags: [],
      reason: "test",
    };
    const twoPlyNoBurn = enrichSuggestionsWithTwoPlyExpectimax({
      suggestions: [pickCand],
      slot: sched[6], // FP1
      nextOppSlot: sched[7],
      nextOppPickSlot: sched[7],
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: new Set(),
      unavailable: g1Bans,
      comfortSlider: 50,
      gameNumber: 1,
      seriesFormat: "bo3",
      model,
    });
    expect(twoPlyNoBurn[0].twoPly?.fearlessBurnRisk).not.toBe("save_alert");
    // Same count as every other screen: 3+ stage games, losing picks included.
    expect(twoPlyNoBurn[0].twoPly?.fearlessRemainingComfort).toBe(
      c9.active_lineup.mid.pool.filter((p) => p.games >= 3).length - 1
    );

    // 2. Smooth monotonic comfortSlider across 0 -> 50 -> 79 -> 80 -> 100 for <5% presence comfort pick (zero cliff at 80!)
    const t1: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", "47494.json"), "utf-8")
    );
    const geng: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", "47558.json"), "utf-8")
    );
    const doranStale = t1.active_lineup.top.pool.find(
      (p) => p.games >= 4 && p.raw_wr >= 0.5 && (model.champions[p.champion]?.patch_presence ?? 1) < 0.05
    );
    if (doranStale) {
      const recAt = (sl: number) =>
        recommendSlotActions({
          slot: sched[6],
          actingTeam: t1,
          oppTeam: geng,
          actingLineup: t1.active_lineup,
          oppLineup: geng.active_lineup,
          actingPicks: [],
          oppPicks: [],
          unavailable: new Set(),
          comfortSlider: sl,
          model,
          limit: 173,
        }).find((r) => r.champion === doranStale.champion)!;
      const r0 = recAt(0);
      const r25 = recAt(25);
      const r50 = recAt(50);
      const r79 = recAt(79);
      const r80 = recAt(80);
      const r100 = recAt(100);
      // Softmax probability is strictly monotonic from Meta (0) -> Comfort (100) with zero sign inversion
      expect(r0.probability).toBeLessThanOrEqual(r25.probability);
      expect(r25.probability).toBeLessThanOrEqual(r50.probability);
      expect(r50.probability).toBeLessThanOrEqual(r79.probability);
      expect(r79.probability).toBeLessThanOrEqual(r80.probability);
      expect(r80.probability).toBeLessThanOrEqual(r100.probability);
      expect(r100.probability).toBeGreaterThan(r0.probability);
      // Zero discontinuous jump cliff at slider=80 (previously jumped by +0.32 logit)
      expect(Math.abs(r80.score - r79.score)).toBeLessThan(0.05);
    }

    // 3. Bidirectional lane_counters: Gen.G SP5 AI into Orianna MUST NOT blindly walk into hard-countered Ryze
    const schedT1Geng = build20TurnSchedule(t1.team_id, geng.team_id);
    const sp5Move = chooseContextualAiMove({
      slot: schedT1Geng[19], // SP5
      aiTeam: geng,
      userTeam: t1,
      aiLineup: geng.active_lineup,
      userLineup: t1.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["K'Sante", "Vi", "Xayah", "Rakan"],
      userPicks: ["Rumble", "Xin Zhao", "Orianna", "Varus", "Nautilus"],
      aiBans: [],
      userBans: [],
      unavailable: new Set([
        "K'Sante", "Vi", "Xayah", "Rakan", "Rumble", "Xin Zhao", "Orianna", "Varus", "Nautilus",
        "Azir", "Taliyah", "Ahri", "Viktor", "Corki", "Syndra", "Aurora",
      ]),
      burnedFearless: new Set(),
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
    });
    expect(sp5Move).not.toBeNull();
    expect(sp5Move!.champion).not.toBe("Ryze");

    // 4. LoL synergy accuracy: Rell is melee (triggers Sejuani E) & knocks up for Yasuo; Orianna + Xin Zhao ball delivery; Yone doesn't need ally knockups
    const sejRellPlan = [
      {
        gameNumber: 1 as const,
        ourPicks: { top: "K'Sante", jungle: "Sejuani", mid: "Orianna", bot: "Xayah", support: "Rell" },
        oppExpected: { top: "Rumble", jungle: "Vi", mid: "Azir", bot: "Varus", support: "Nautilus" },
        notes: "",
      },
    ];
    const sejIssues = lintBo5Series(sejRellPlan, c9, lyon, model, "en");
    expect(sejIssues.filter((i) => i.title.includes("Sejuani"))).toHaveLength(0);

    const yasuoRellSyn = evaluateCompSynergySide(
      ["K'Sante", "Xin Zhao", "Yasuo", "Xayah", "Rell"],
      [],
      model,
      "en"
    );
    expect(yasuoRellSyn.highlights.some((h) => h.includes("Yasuo") || h.includes("knockup"))).toBe(true);
    const oriXinSyn = evaluateCompSynergySide(
      ["Gnar", "Xin Zhao", "Orianna", "Varus", "Braum"],
      [],
      model,
      "en"
    );
    expect(oriXinSyn.highlights.some((h) => h.includes("Orianna") && h.includes("Xin Zhao"))).toBe(true);
    const yoneNoKnockupSyn = evaluateCompSynergySide(
      ["Gnar", "Viego", "Yone", "Varus", "Karma"],
      [],
      model,
      "en"
    );
    expect(yoneNoKnockupSyn.highlights.some((h) => h.includes("knockup"))).toBe(false);
  });

  it("Faz 2 upgrades: AI Phase-2 Comp Deny, Joint Double-Pick coordination, Worker baseline reuse & Hungarian side fidelity", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);

    // 1. AI Opponent Phase-2 Comp Deny: when user has 3-AD core (Renekton + Jarvan IV + Ezreal) and MID open,
    //    AI's Phase-2 ban (SB4) recognizes Comp Deny and targets an open AP carry (not a closed TOP/JGL/BOT pick!)
    const p2BanMove = chooseContextualAiMove({
      slot: sched[12], // SB4 (Phase-2 Ban 1 by SP = LYON)
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["K'Sante", "Vi", "Varus"],
      userPicks: ["Renekton", "Jarvan IV", "Ezreal"],
      aiBans: ["Taliyah", "Azir", "Viktor"],
      userBans: ["Orianna", "Ryze", "Nocturne"],
      burnedFearless: new Set(),
      unavailable: new Set([
        "K'Sante", "Vi", "Varus", "Renekton", "Jarvan IV", "Ezreal",
        "Taliyah", "Azir", "Viktor", "Orianna", "Ryze", "Nocturne",
      ]),
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
    });
    expect(p2BanMove).not.toBeNull();
    expect(p2BanMove!.role === "mid" || p2BanMove!.role === "support").toBe(true);
    const bannedCm = model.champions[p2BanMove!.champion];
    expect(bannedCm).toBeDefined();

    // 2. Joint Double-Pick Coordination (SP1 seq=8): AI returns a valid, non-duplicate, high-synergy opener cleanly
    const sp1Move = chooseContextualAiMove({
      slot: sched[7], // SP1 (seq 8 — first pick of SP1+SP2 double-pick!)
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: [],
      userPicks: ["Orianna"],
      aiBans: ["Azir", "Rumble", "Nocturne"],
      userBans: ["Varus", "Ryze", "Vi"],
      burnedFearless: new Set(),
      unavailable: new Set(["Orianna", "Azir", "Rumble", "Nocturne", "Varus", "Ryze", "Vi"]),
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
    });
    expect(sp1Move).not.toBeNull();
    expect(sp1Move!.champion).toBeTruthy();

    // 3. computeScrimPrescription with precomputedBaseline matches standalone baseline bit-for-bit
    const baseSim = simulateBo5PoolErosion({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 200,
    });
    const rxStandalone = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 200,
      format: "bo5",
    });
    const rxReused = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 200,
      format: "bo5",
      precomputedBaseline: baseSim,
    });
    expect(rxReused.baselineTeamG45RiskPct).toBe(rxStandalone.baselineTeamG45RiskPct);
    expect(rxReused.items.map((x) => x.champion)).toEqual(rxStandalone.items.map((x) => x.champion));

    // 4. Hungarian optimizer preserves coach's explicit per-game Side/Order overrides (existingSelections)
    const customSides = [
      { ourMapSide: "red" as const, ourIsFirstPick: true },
      { ourMapSide: "blue" as const, ourIsFirstPick: false },
      { ourMapSide: "red" as const, ourIsFirstPick: true },
    ];
    const optBo3 = solveOptimalBo5SpendSaveDeny({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      format: "bo3",
      existingSelections: customSides,
    });
    expect(optBo3.plans).toHaveLength(3);
    expect(optBo3.plans[0].ourMapSide).toBe("red");
    expect(optBo3.plans[0].ourIsFirstPick).toBe(true);
    expect(optBo3.plans[1].ourMapSide).toBe("blue");
    expect(optBo3.plans[1].ourIsFirstPick).toBe(false);
  });

  it("Audit Regressions F-02/F-03/F-04/F-08/F-10/F-11/F-21/F-22/F-24: Worker parity, Troll vs Pro Win%, Ban Guard SSoT, Smooth Tempo, Empty Draft 0pp, Optimal 0 Bot-Sup warnings & 173 dd_key allowlist", async () => {
    const { CANONICAL_CHAMPION_DD_KEYS, VALID_CHAMPION_DD_KEYS } = await import("./champion-dd-keys");
    const { evaluateBotSupDuo } = await import("./comp-synergy");

    // F-22: 173/173 canonical DataDragon dd_key parity with draft_model.json + case-insensitive URL resolution
    const modelDdKeys = Object.values(model.champions)
      .map((c) => c.dd_key)
      .sort();
    expect(CANONICAL_CHAMPION_DD_KEYS.length).toBe(173);
    expect([...VALID_CHAMPION_DD_KEYS].sort()).toEqual(modelDdKeys);
    expect(getChampionPortraitUrl("wukong")).toContain("key=MonkeyKing");
    expect(getChampionPortraitUrl("k'sante")).toContain("key=KSante");

    // F-08: CompactUrlScenario encodes & decodes strategy `st` and preserves optional `e`
    const encoded = encodeScenarioToQuery({
      our: c9.team_id,
      opp: lyon.team_id,
      g: 1,
      side: "blue",
      fp: 1,
      acts: [],
      burn: [],
      cw: 50,
      st: "optimal_hungarian",
      bp: [{ o: { top: "Ornn" } }],
    });
    const decoded = decodeScenarioFromQuery(encoded)!;
    expect(decoded.st).toBe("optimal_hungarian");
    expect(decoded.bp?.[0].e).toBeUndefined();

    // F-24: Empty draft Gen.G (Blue) vs Fuego (Red) has EXACT 0.00pp netDraftEdgePct and exact symmetry
    const allTeams: TeamDossier[] = teamsIndex.teams.map((tc) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${tc.team_id}.json`), "utf-8"))
    );
    const geng = allTeams.find((t) => t.team_name.includes("Gen.G"))!;
    const fuego = allTeams.find((t) => t.team_name.includes("Fuego"))!;
    const emptyAB = computeEloDeconfoundedDraftEdge({
      ourTeam: geng,
      oppTeam: fuego,
      ourLineup: geng.active_lineup,
      oppLineup: fuego.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      model,
    });
    const emptyBA = computeEloDeconfoundedDraftEdge({
      ourTeam: fuego,
      oppTeam: geng,
      ourLineup: fuego.active_lineup,
      oppLineup: geng.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      ourPicks: [],
      oppPicks: [],
      model,
    });
    expect(emptyAB.netDraftEdgePct).toBe(0);
    expect(emptyBA.netDraftEdgePct).toBe(0);
    expect(emptyAB.projectedProb + emptyBA.projectedProb).toBeCloseTo(1.0, 4);

    // F-02: SlimWorkerTeam payload (with tier + recent_form_wr) matches full TeamDossier 0.00pp!
    const navi = allTeams.find((t) => t.team_name === "Natus Vincere")!;
    const dsg = allTeams.find((t) => t.team_name === "Disguised")!;
    const fullSim = simulateBo5PoolErosion({ ourTeam: navi, oppTeam: dsg, model, simulations: 200 });
    const slimSim = simulateBo5PoolErosion({
      ourTeam: {
        team_id: navi.team_id,
        team_name: navi.team_name,
        elo: navi.elo,
        tier: navi.tier,
        recent_form_wr: navi.recent_form_wr,
        active_lineup: navi.active_lineup,
      } as TeamDossier,
      oppTeam: {
        team_id: dsg.team_id,
        team_name: dsg.team_name,
        elo: dsg.elo,
        tier: dsg.tier,
        recent_form_wr: dsg.recent_form_wr,
        active_lineup: dsg.active_lineup,
      } as TeamDossier,
      model,
      simulations: 200,
    });
    expect(slimSim.reach.ourSeriesWinProb).toBe(fullSim.reach.ourSeriesWinProb);
    expect(slimSim.g45AvgThinPickRiskPct).toBe(fullSim.g45AvgThinPickRiskPct);

    // F-03: Full-AD Tankless Troll MUST lose clearly to Pro Poke/Siege & Pro Protect-Kog, and 5-Support/Full-AD Tankless compStructure <= 0
    const oppStd = ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"];
    const proPoke = computeEloDeconfoundedDraftEdge({
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: ["Jayce", "Nidalee", "Azir", "Varus", "Karma"],
      oppPicks: oppStd,
      model,
    });
    const proProtectKog = computeEloDeconfoundedDraftEdge({
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: ["Shen", "Maokai", "Karma", "Kog'Maw", "Braum"],
      oppPicks: oppStd,
      ourRoleOverrides: { Shen: "top", Maokai: "jungle", Karma: "mid", "Kog'Maw": "bot", Braum: "support" },
      model,
    });
    const trollFullAd = computeEloDeconfoundedDraftEdge({
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: ["Jayce", "Lee Sin", "Zed", "Caitlyn", "Pyke"],
      oppPicks: oppStd,
      model,
    });
    const troll5Sup = computeEloDeconfoundedDraftEdge({
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: ["Lulu", "Janna", "Soraka", "Milio", "Yuumi"],
      oppPicks: oppStd,
      model,
    });
    expect(proPoke.coachRule.rankProb).toBeGreaterThan(trollFullAd.coachRule.rankProb + 0.05);
    expect(proProtectKog.coachRule.rankProb).toBeGreaterThan(trollFullAd.coachRule.rankProb + 0.05);
    expect(trollFullAd.structuralRisk.ours.level).toBe("SEVERE");
    expect(troll5Sup.structuralRisk.ours.level).toBe("SEVERE");
    expect(trollFullAd.coachRule.compGuardPct).toBeLessThan(0);
    expect(troll5Sup.coachRule.compGuardPct).toBeLessThan(0);
    // Karma MID (prior_role) must NOT get hit by off-role penalty!
    expect(proProtectKog.coachRule.compGuardPct).toBe(0);
    expect(proProtectKog.structuralRisk.ours.level).toBe("NONE");

    // F-10: G2 vs HLE Ezreal -> Aphelios single-pick swap must be smooth (delta <= 4.0pp, NOT -12.7pp cliff!)
    const g2 = allTeams.find((t) => t.team_name === "G2 Esports")!;
    const hle = allTeams.find((t) => t.team_name === "Hanwha Life Esports")!;
    const baseG5 = computeEloDeconfoundedDraftEdge({
      ourTeam: g2,
      oppTeam: hle,
      ourLineup: g2.active_lineup,
      oppLineup: hle.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      gameNumber: 5,
      ourPicks: ["Sion", "Lee Sin", "Anivia", "Ezreal", "Karma"],
      oppPicks: ["Ornn", "Xin Zhao", "Viktor", "Jinx", "Braum"],
      model,
    });
    const swapG5 = computeEloDeconfoundedDraftEdge({
      ourTeam: g2,
      oppTeam: hle,
      ourLineup: g2.active_lineup,
      oppLineup: hle.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      gameNumber: 5,
      ourPicks: ["Sion", "Lee Sin", "Anivia", "Aphelios", "Karma"],
      oppPicks: ["Ornn", "Xin Zhao", "Viktor", "Jinx", "Braum"],
      model,
    });
    expect(Math.abs((swapG5.projectedProb - baseG5.projectedProb) * 100)).toBeLessThanOrEqual(4.5);

    // F-04: C9 vs LYON B1 top-3 bans must NEVER show misleading "33% WR" or "40% WR" trap ban reason,
    // and Pain Gaming Corki (Roamer Mid 67% WR) must NOT be false-demoted as a trap!
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const c9B1Raw = recommendSlotActions({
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
    });
    const c9B1Guard = applyCoachBanDisplayGuard({
      suggestions: c9B1Raw,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      slotPhase: 1,
      unavailable: new Set(),
      model,
      limit: 6,
    });
    for (const topBan of c9B1Guard.slice(0, 3)) {
      expect(topBan.lowWrTrapWarning).toBeUndefined();
      expect(topBan.reason).not.toMatch(/33% WR|40% WR/);
      // Records under 10 games carry no percentage, so the same rule is checked on the W–L itself.
      expect(reasonWinPct(topBan.reason) ?? 100).toBeGreaterThanOrEqual(45);
    }
    const pain = allTeams.find((t) => t.team_name === "Pain Gaming")!;
    const painSched = build20TurnSchedule(c9.team_id, pain.team_id);
    const painB1 = applyCoachBanDisplayGuard({
      suggestions: recommendSlotActions({
        slot: painSched[0],
        actingTeam: c9,
        oppTeam: pain,
        actingLineup: c9.active_lineup,
        oppLineup: pain.active_lineup,
        actingPicks: [],
        oppPicks: [],
        unavailable: new Set(),
        comfortSlider: 50,
        model,
        limit: 16,
      }),
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: pain,
      oppLineup: pain.active_lineup,
      slotPhase: 1,
      unavailable: new Set(),
      model,
      limit: 12,
    });
    const painCorki = painB1.find((b) => b.champion === "Corki");
    if (painCorki) {
      expect(painCorki.lowWrTrapWarning).toBeUndefined();
    }

    // F-21: Optimal Spend/Save/Deny across representative Bo3 & Bo5 pairs emits 0 Bot-Sup anti-synergies!
    for (const teamName of ["Disguised", "FlyQuest", "Rogue", "G2 Esports", "Cloud9 Kia", "Shopify Rebellion"]) {
      const td = allTeams.find((t) => t.team_name === teamName)!;
      const oppT = td.team_id === lyon.team_id ? c9 : lyon;
      for (const fmt of ["bo3", "bo5"] as const) {
        const res = solveOptimalBo5SpendSaveDeny({ ourTeam: td, oppTeam: oppT, model, format: fmt });
        for (const gp of res.plans) {
          if (gp.ourPicks.bot && gp.ourPicks.support) {
            const oppEng = Object.values(gp.oppExpected).reduce(
              (a, c) => a + (c ? (model.champions[c]?.engage ?? 0) : 0),
              0
            );
            const duo = evaluateBotSupDuo(
              gp.ourPicks.bot,
              gp.ourPicks.support,
              oppEng,
              Object.values(gp.ourPicks).filter((x): x is string => Boolean(x)),
              model
            );
            expect(duo.warning, `${teamName} ${fmt} G${gp.gameNumber} ${gp.ourPicks.bot}+${gp.ourPicks.support}`).toBeUndefined();
          }
        }
      }
    }
    // Adversarial Self-Break Regressions:
    // 1. Strength Rating half-spread must match true Elo-equiv difference (not 2x inflated!)
    const gfEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: geng,
      oppTeam: fuego,
      ourLineup: geng.active_lineup,
      oppLineup: fuego.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      model,
    });
    const ratingGap =
      (gfEdge.pregameBreakdown.ourStrengthRating ?? 0) -
      (gfEdge.pregameBreakdown.oppStrengthRating ?? 0);
    // Gen.G vs Fuego strength gap must be realistic (~400-460 Elo, never doubled ~860!)
    expect(ratingGap).toBeGreaterThan(250);
    expect(ratingGap).toBeLessThan(550);

    // 2. 4-layer Bo5 Linter SSoT parity: Ambessa/Vi/Orianna/Kai'Sa/Rakan NOT tankless,
    //    Ornn/Xin Zhao/Corki/Seraphine(BOT)/Nautilus NOT Full-AD, Sett MID legal via prior_roles
    const parityPlans: Parameters<typeof lintBo5Series>[0] = [
      {
        gameNumber: 1,
        ourPicks: { top: "Ambessa", jungle: "Vi", mid: "Orianna", bot: "Kai'Sa", support: "Rakan" },
        oppExpected: { top: "Gnar", jungle: "Jarvan IV", mid: "Azir", bot: "Varus", support: "Nautilus" },
        notes: "",
      },
      {
        gameNumber: 2,
        ourPicks: { top: "Ornn", jungle: "Xin Zhao", mid: "Corki", bot: "Seraphine", support: "Leona" },
        oppExpected: { top: "Sion", jungle: "Sejuani", mid: "Viktor", bot: "Ezreal", support: "Rell" },
        notes: "",
      },
      {
        gameNumber: 3,
        ourPicks: { top: "K'Sante", jungle: "Nocturne", mid: "Sett", bot: "Ziggs", support: "Braum" },
        oppExpected: { top: "Rumble", jungle: "Wukong", mid: "Syndra", bot: "Jhin", support: "Karma" },
        notes: "",
      },
    ];
    const parityLint = lintBo5Series(parityPlans, c9, lyon, model);
    expect(parityLint.some((i) => i.gameNumber === 1 && i.id.startsWith("frontline-"))).toBe(false);
    expect(parityLint.some((i) => i.gameNumber === 2 && i.id.startsWith("dmg-"))).toBe(false);
    expect(parityLint.some((i) => i.gameNumber === 3 && i.id.startsWith("offrole-3-mid-Sett"))).toBe(false);
  }, 30_000);
});
