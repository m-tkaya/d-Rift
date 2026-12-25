import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  advise2026FirstSelection,
  applyCoachBanDisplayGuard,
  assignPickSlotRoles,
  auditProDraftReplay,
  autoFillBo5Series,
  build20TurnSchedule,
  chooseContextualAiMove,
  computeEloDeconfoundedDraftEdge,
  decodeScenarioFromQuery,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  encodeScenarioToQuery,
  evalRoleScopedRosterFit,
  lintBo5Series,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
} from "./draft-engine";
import {
  applyCoachPickCompGuard,
  applyScrimIntelOverlay,
  computeFiveAxisCompAudit,
  solve2026RoFsMinimax,
  summarizeBo5GameComps,
} from "./pro-coach";
import { createCoachNote, getRelevantCoachNotes } from "./coach-notes";
import {
  filterFilmPerspectiveRows,
  hydrateMatchFilmBundle,
  hydrateShowcaseSeriesToFilm,
  pickSeqToBadge,
  summarizeFilmRows,
} from "./film-room";
import { DICTIONARY } from "./i18n";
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

  it("diagnoses target bans and setup tells in both EN and TR", () => {
    const openAll = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    const diagTarget = diagnoseOpponentBan("Nocturne", 1, c9.active_lineup, openAll, model, "en");
    expect(["target_comfort", "target_hot"]).toContain(diagTarget.category);
    expect(diagTarget.headline).toContain("Blaber");

    const diagTellTr = diagnoseOpponentBan("Poppy", 1, undefined, openAll, model, "tr");
    expect(diagTellTr.category).toBe("setup_tell");
    expect(diagTellTr.headline).toContain("Draft İpucu");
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

  it("round-trips shareable URL state and maintains 100% EN/TR dictionary parity", () => {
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
    const trKeys = Object.keys(DICTIONARY.tr).sort();
    expect(trKeys).toEqual(enKeys);
    for (const k of enKeys) {
      expect(DICTIONARY.en[k as keyof typeof DICTIONARY.en].length).toBeGreaterThan(0);
      expect(DICTIONARY.tr[k as keyof typeof DICTIONARY.tr].length).toBeGreaterThan(0);
    }
  });

  it("enforces non-negative monotonic weights, map_side_blue > first_pick_order, and G3-5 FP1 decay", () => {
    for (const [k, w] of Object.entries(model.logistic_weights)) {
      expect(w, `weight ${k} must be >= 0`).toBeGreaterThanOrEqual(0);
    }
    expect(model.logistic_weights.intercept).toBe(0);
    expect(model.logistic_weights.map_side_blue).toBeGreaterThan(
      model.logistic_weights.first_pick_order
    );

    // Game 3-5 First Pick advantage decays under Hard Fearless (Kim Jeong-soo rule).
    // With honest unconfounded multivariate fit (first_pick_order === 0), G4 <= G1 and fpDecayApplied === true;
    // with any positive first_pick_order weight, G4 is strictly less than G1.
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
    expect(g4Edge.pregameBreakdown.fpDecayApplied).toBe(true);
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

    // Legal pro meta comps incur ZERO structuralGuard distortion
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
    expect(cleanEdge.factorsPct.structuralGuard).toBe(0);
    expect(cleanEdge.compDiagnostics.ourProfile.earlyPower).toBeGreaterThan(0);
    expect(cleanEdge.compDiagnostics.oppProfile.tankiness).toBeGreaterThan(0);

    // 5-AD off-role troll comp drops severely (< 32%) and remains strictly symmetric under side swap!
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
    expect(trollFwd.projectedProb).toBeLessThan(0.32);
    expect(trollFwd.factorsPct.structuralGuard).toBeLessThan(-15);
    expect(trollFwd.compDiagnostics.ourProfile.offRoleChamps.length).toBeGreaterThanOrEqual(2);
    expect(Math.abs(trollFwd.projectedProb + trollRev.projectedProb - 1.0)).toBeLessThan(0.001);
    expect(Math.abs(trollFwd.factorsPct.structuralGuard + trollRev.factorsPct.structuralGuard)).toBeLessThan(0.1);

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
    expect((banCm.role_probs.bot ?? 0) + (banCm.role_probs.support ?? 0)).toBeGreaterThanOrEqual(0.24);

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
    expect(metaRecs[0].rosterFit).toBeDefined();
    expect(comfortRecs[0].score).not.toBe(metaRecs[0].score);
  });

  it("assignPickSlotRoles guarantees 5 unique roles and zero duplicate starters for any out-of-order picks", () => {
    const pickSlots = [{ i: 6 }, { i: 9 }, { i: 10 }, { i: 17 }, { i: 18 }];
    // Out-of-order picks: BOT (Varus), JGL (Vi), SUP (Nautilus), leaving slots 4 & 5 open
    const actions = Array(20).fill("");
    actions[6] = "Varus";
    actions[9] = "Vi";
    actions[10] = "Nautilus";
    const resolved = resolveTeamRolesAndFlex(
      ["Varus", "Vi", "Nautilus"],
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
    const maySeries = ssBundle.series.find((s) => s.series_id === "2953533");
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
    const burnedByG4 = oppTopG123.filter((c) => dhoklaComfort.has(c)).length;
    expect(burnedByG4).toBeGreaterThanOrEqual(2);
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
    const mkoi = loadByName("Movistar KOI");
    const dk = loadByName("Dplus KIA");
    const vit = loadByName("Team Vitality");

    // 1. Single-player pockets: ONLY Myrwn (TOP 3g) plays Varus on MKOI; ONLY Tactical (BOT 2g) plays Cassiopeia on C9; ONLY BeryL (SUP 3g) plays Maokai on DK
    const mkoiVarus = resolveTeamRolesAndFlex(["Varus"], model, mkoi, mkoi.active_lineup, "en").resolvedPicks[0];
    expect(mkoiVarus.primaryRole).toBe("top");
    expect(mkoiVarus.flexBadge).toBe("pocket_flex");

    const c9Cass = resolveTeamRolesAndFlex(["Cassiopeia"], model, c9, c9.active_lineup, "en").resolvedPicks[0];
    expect(c9Cass.primaryRole).toBe("bot");
    expect(c9Cass.flexBadge).toBe("pocket_flex");

    const dkMaokai = resolveTeamRolesAndFlex(["Maokai"], model, dk, dk.active_lineup, "en").resolvedPicks[0];
    expect(dkMaokai.primaryRole).toBe("support");
    expect(dkMaokai.flexBadge).toBe("pocket_flex");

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
      roleProbs: model.champions["Cassiopeia"].role_probs,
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
      if ((meta.role_probs.bot ?? 0) >= 0.25) burnedAllBot.add(champ);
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

    // 4. Symmetric RoFS Minimax keeps exact P(A) + P(B) === 1.0000 with calibrated team signal
    const rofsA = solve2026RoFsMinimax({ ourTeam: c9, oppTeam: lyon, gameNumber: 1, selector: "us", model, locale: "en" });
    const rofsB = solve2026RoFsMinimax({ ourTeam: lyon, oppTeam: c9, gameNumber: 1, selector: "us", model, locale: "en" });
    expect(Math.abs(rofsA.terminalMatrix.blue_sp.ourWinProb + rofsB.terminalMatrix.red_fp.ourWinProb - 1.0)).toBeLessThan(0.001);
  });
});
