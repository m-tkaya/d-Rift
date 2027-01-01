import { countCoachAdded } from "../player-data";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import { buildOpponentBrief, computeLiveFearlessPressure } from "../brief-engine";
import {
  autoFillBo5Series,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  computeScrimPrescription,
  computeSeriesOutcomeProbs,
  lintBo5Series,
  reconcileBo5PlansWithVetoes,
  recommendSlotActions,
  ROLES,
  simulateBo5PoolErosion,
  solveOptimalBo5SpendSaveDeny,
} from "../draft-engine";
import {
  applyPlayerOverridesToLineup,
  computeFiveAxisCompAudit,
  computeLaneH2HReport,
  computeOpponentTargetDumbbell,
  computePlayerPoolStressDelta,
  countPlayerComfortPicks,
  countPlayerOverrides,
  createCustomAcademyPlayer,
  extractVetoedRoleChampionKeys,
  loadPersistedRosterSwaps,
  loadPlayerChampOverrides,
  playerChampOverrideKey,
  rosterSwapKey,
  savePersistedRosterSwaps,
  savePlayerChampOverrides,
  type PersistedRosterSwapMap,
  type PlayerChampOverrideMap,
} from "../pro-coach";
import type {
  DraftModelBundle,
  PlayerProfile,
  Role,
  TeamDossier,
  TeamsIndexBundle,
} from "../types";

const dataDir = path.resolve(__dirname, "../../../public/data");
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
const t1Entry = teamsIndex.teams.find((t) => t.team_name === "T1");
const t1: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", `${t1Entry?.team_id}.json`), "utf-8")
);

function installMockWindowStorage() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  (globalThis as unknown as { window?: { localStorage: typeof mockLocalStorage } }).window = {
    localStorage: mockLocalStorage,
  };
  return store;
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe("Workstreams 1–4 Unit Verification", () => {
  it("persists Player Overrides (Data | Core | Scrim | Veto) across Bo1/Bo3/Bo5 and projects lineup cleanly", () => {
    installMockWindowStorage();

    const midStarter = c9.active_lineup.mid;
    const topChamp = midStarter.pool[0].champion;
    const scrimAdd = "Galio";
    const coreAdd = "LeBlanc";

    const overrides: PlayerChampOverrideMap = {
      [playerChampOverrideKey(c9.team_id, midStarter.player_id, topChamp)]: "veto",
      [playerChampOverrideKey(c9.team_id, midStarter.player_id, scrimAdd)]: "scrim",
      [playerChampOverrideKey(c9.team_id, midStarter.player_id, coreAdd)]: "core",
    };

    savePlayerChampOverrides(overrides);
    const reloaded = loadPlayerChampOverrides();
    expect(reloaded).toEqual(overrides);
    expect(countPlayerOverrides(c9.team_id, midStarter.player_id, reloaded)).toBe(3);

    // Lineup projection applies Veto removal + Scrim/Core comfort promotions identically across all formats
    for (const fmt of ["bo1", "bo3", "bo5"] as const) {
      const projected = applyPlayerOverridesToLineup({
        teamId: c9.team_id,
        lineup: c9.active_lineup,
        overrides: reloaded,
        model,
      });

      const projectedMid = projected.mid;
      expect(projectedMid.pool.some((p) => p.champion === topChamp)).toBe(false);
      const galio = projectedMid.pool.find((p) => p.champion === scrimAdd);
      const leblanc = projectedMid.pool.find((p) => p.champion === coreAdd);
      // V5-01: coach marks never invent games or wins.
      for (const [entry, champion, coachReady] of [
        [galio, scrimAdd, "scrim"],
        [leblanc, coreAdd, "core"],
      ] as const) {
        const recorded = midStarter.pool.find((p) => p.champion === champion);
        expect(entry).toMatchObject({ games: recorded?.games ?? 0, wins: recorded?.wins ?? 0, coachReady });
      }

      const vetoKeys = extractVetoedRoleChampionKeys(c9.team_id, c9.active_lineup, reloaded);
      expect(vetoKeys).toContain(`mid:${topChamp}`);

      // Verify Bo1/Bo3/Bo5 brief consumes overridden lineup without errors
      const brief = buildOpponentBrief({
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: projected,
        oppLineup: lyon.active_lineup,
        teamsIndex,
        model,
        matchFormat: fmt,
      });
      expect(brief.length).toBe(5);
    }
  });

  it("supports 220+ pro player Transfer swap, Custom Academy player, Lane H2H Overlap, and monotonic 2,000-sim Stress Delta", () => {
    installMockWindowStorage();

    // 1. Directory contains 220+ pro players for Transfer / Try-Out search
    expect(teamsIndex.players_directory.length).toBeGreaterThanOrEqual(220);
    const fakerProfile = t1.active_lineup.mid;
    expect(fakerProfile.player_name).toBe("Faker");

    // 2. Persist a Transfer roster swap (T1 Faker -> C9 Mid) and verify round-trip
    const swapMap: PersistedRosterSwapMap = {
      [rosterSwapKey(c9.team_id, "mid")]: {
        kind: "transfer",
        sourceTeamId: t1.team_id,
        sourceTeamName: t1.team_name,
        player: fakerProfile,
      },
    };
    savePersistedRosterSwaps(swapMap);
    const loadedSwaps = loadPersistedRosterSwaps();
    expect(loadedSwaps[rosterSwapKey(c9.team_id, "mid")]?.player.player_name).toBe("Faker");

    // 3. Lane H2H Report: Shared Overlap Steal/Deny Battleground + Pro Lane Counters + G1->G5 Runway
    const h2hBo5 = computeLaneH2HReport({
      role: "mid",
      player: fakerProfile,
      oppPlayer: lyon.active_lineup.mid,
      model,
      format: "bo5",
    });
    expect(h2hBo5.sharedOverlap.length).toBeGreaterThan(0);
    expect(h2hBo5.runway).toHaveLength(5);
    expect(h2hBo5.runway[0].ourRemaining).toBeGreaterThanOrEqual(h2hBo5.runway[4].ourRemaining);

    const h2hBo3 = computeLaneH2HReport({
      role: "mid",
      player: fakerProfile,
      oppPlayer: lyon.active_lineup.mid,
      model,
      format: "bo3",
    });
    expect(h2hBo3.runway).toHaveLength(3);

    // 4. Custom / Academy player creation + Scrim overrides
    const academyMid = createCustomAcademyPlayer("C9 Academy Mid", "mid");
    expect(academyMid.player_id).toContain("custom-mid-");
    expect(academyMid.pool).toHaveLength(0);
    const academyLineup: Record<Role, PlayerProfile> = {
      ...c9.active_lineup,
      mid: academyMid,
    };
    const academyBoosted = applyPlayerOverridesToLineup({
      teamId: c9.team_id,
      lineup: academyLineup,
      overrides: {
        [playerChampOverrideKey(c9.team_id, academyMid.player_id, "Orianna")]: "core",
        [playerChampOverrideKey(c9.team_id, academyMid.player_id, "Azir")]: "core",
      },
      model,
    });
    // V5-01: two Core marks add planning depth, not stage comfort.
    expect(academyBoosted.mid.comfort_count_ge3).toBe(0);
    expect(countCoachAdded(academyBoosted.mid)).toBe(2);

    // 5. 2,000-sim Stress Delta responds monotonically to adding comfort vs vetoing comfort
    const botStarter = c9.active_lineup.bot;
    const expandedBotOverrides: PlayerChampOverrideMap = {
      [playerChampOverrideKey(c9.team_id, botStarter.player_id, "Zeri")]: "core",
      [playerChampOverrideKey(c9.team_id, botStarter.player_id, "Sivir")]: "core",
      [playerChampOverrideKey(c9.team_id, botStarter.player_id, "Jinx")]: "core",
    };
    const expandedLineup = applyPlayerOverridesToLineup({
      teamId: c9.team_id,
      lineup: c9.active_lineup,
      overrides: expandedBotOverrides,
      model,
    });
    const deltaAfterAdd = computePlayerPoolStressDelta({
      side: "our",
      role: "bot",
      ourTeam: c9,
      oppTeam: lyon,
      baselineOurLineup: c9.active_lineup,
      currentOurLineup: expandedLineup,
      baselineOppLineup: lyon.active_lineup,
      currentOppLineup: lyon.active_lineup,
      format: "bo5",
      model,
    });
    expect(deltaAfterAdd.hasChanges).toBe(true);
    expect(deltaAfterAdd.targetGameLabel).toBe("G5");
    expect(deltaAfterAdd.deltaPts).toBeLessThanOrEqual(0);

    const top3Bot = botStarter.pool.slice(0, 3).map((p) => p.champion);
    const vetoOverrides: PlayerChampOverrideMap = Object.fromEntries(
      top3Bot.map((ch) => [playerChampOverrideKey(c9.team_id, botStarter.player_id, ch), "veto"])
    );
    const vetoedLineup = applyPlayerOverridesToLineup({
      teamId: c9.team_id,
      lineup: c9.active_lineup,
      overrides: vetoOverrides,
      model,
    });
    const deltaAfterVeto = computePlayerPoolStressDelta({
      side: "our",
      role: "bot",
      ourTeam: c9,
      oppTeam: lyon,
      baselineOurLineup: c9.active_lineup,
      currentOurLineup: vetoedLineup,
      baselineOppLineup: lyon.active_lineup,
      currentOppLineup: lyon.active_lineup,
      format: "bo5",
      model,
    });
    expect(deltaAfterVeto.hasChanges).toBe(true);
    expect(deltaAfterVeto.deltaPts).toBeGreaterThanOrEqual(0);
  });

  it("enforces Red Side + First Pick 20-step order, Hard Fearless G1->G2 pick lockouts with ban reset, and Full-AD tankless Comp Audit penalties", () => {
    // 1. 2026 First Selection: Our team is Red Map Side + First Pick (FP)
    const redFpSchedule = build20TurnSchedule(c9.team_id, lyon.team_id);
    expect(redFpSchedule).toHaveLength(20);
    // FP owns turns 1, 3, 5 (B1-B3), 7 (P1), 10, 11 (P2-P3), 14, 16 (B4-B5), 18, 19 (P4-P5)
    const fpSeqs = redFpSchedule.filter((s) => s.teamId === c9.team_id).map((s) => s.seq);
    expect(fpSeqs).toEqual([1, 3, 5, 7, 10, 11, 14, 16, 18, 19]);
    // SP owns turns 2, 4, 6 (B1-B3), 8, 9 (P1-P2), 12 (P3), 13, 15 (B4-B5), 17, 20 (P4-P5)
    const spSeqs = redFpSchedule.filter((s) => s.teamId === lyon.team_id).map((s) => s.seq);
    expect(spSeqs).toEqual([2, 4, 6, 8, 9, 12, 13, 15, 17, 20]);

    // 2. Hard Fearless Game 1 -> Game 2: G1 picks stay burned, G1 bans reset and become legal again
    const g1Bans = ["Rumble", "Azir", "Vi", "Varus", "Alistar", "Orianna", "Ahri", "Gnar", "Poppy", "K'Sante"];
    const g1Picks = ["Ambessa", "Sejuani", "Taliyah", "Kai'Sa", "Rell", "Renekton", "Wukong", "Syndra", "Ezreal", "Nautilus"];
    const g2Unavailable = new Set<string>(g1Picks); // ONLY G1 picks carry over; G1 bans reset!
    const g2Turn1Recs = recommendSlotActions({
      slot: redFpSchedule[0],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: g2Unavailable,
      comfortSlider: 50,
      gameNumber: 2,
      model,
      limit: 20,
    });
    const recChamps = new Set(g2Turn1Recs.map((r) => r.champion));
    for (const burnedPick of g1Picks) {
      expect(recChamps.has(burnedPick)).toBe(false);
    }
    // At least one G1-banned champion must be eligible again in Game 2 (bans reset!)
    expect(g1Bans.some((b) => !g2Unavailable.has(b))).toBe(true);
    expect(g1Bans.some((b) => recChamps.has(b))).toBe(true);

    // 3. Full-AD Tankless Comp Audit stress test: Jayce / Graves / Zed / Caitlyn / Pyke
    const fullAdTankless = ["Jayce", "Graves", "Zed", "Caitlyn", "Pyke"];
    const balancedMeta = ["K'Sante", "Sejuani", "Orianna", "Varus", "Rell"];
    const oppBalanced = ["Renekton", "Wukong", "Azir", "Kai'Sa", "Nautilus"];

    const auditFullAd = computeFiveAxisCompAudit({
      ourPicks: fullAdTankless,
      oppPicks: oppBalanced,
      model,
      locale: "en",
    });
    expect(auditFullAd.ready).toBe(true);
    expect(auditFullAd.redFlags.length).toBeGreaterThanOrEqual(2);
    const flagText = auditFullAd.redFlags.map((f) => f.label).join(" ");
    expect(flagText).toMatch(/Full AD|100% AD|Physical/i);
    expect(flagText).toMatch(/Frontline|Tankless|0 Frontline/i);

    const edgeFullAd = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: fullAdTankless,
      oppPicks: oppBalanced,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      model,
    });
    const edgeBalanced = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: balancedMeta,
      oppPicks: oppBalanced,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      model,
    });
    expect(edgeFullAd.structuralRisk.ours.level).toBe("SEVERE");
    expect(edgeBalanced.structuralRisk.ours.level).toBe("NONE");
    expect(edgeFullAd.coachRule.rankProb).toBeLessThan(edgeBalanced.coachRule.rankProb);
  });

  it("enforces strict Bo1 / Bo3 / Bo5 format coherence in Prep Brief copy and primary drill-downs", () => {
    const bo1Brief = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      teamsIndex,
      model,
      matchFormat: "bo1",
    });
    const bo1Card5 = bo1Brief[4];
    expect(bo1Card5.tag).toBe("SINGLE GAME");
    expect(bo1Card5.drillDown.workspace).toBe("draft");
    expect(bo1Card5.drillDown.label).toContain("Launch Live Bo1 Draft");
    expect(`${bo1Card5.headline} ${bo1Card5.detail}`).toMatch(/single-game|comfort|target-ban/i);
    expect(`${bo1Card5.headline} ${bo1Card5.detail}`).not.toMatch(/Game 4|Game 5|Games 4–5|Game 3/i);

    const bo3Brief = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      teamsIndex,
      model,
      matchFormat: "bo3",
    });
    const bo3Card5 = bo3Brief[4];
    expect(bo3Card5.tag).toBe("BO3 FEARLESS");
    expect(bo3Card5.drillDown.workspace).toBe("bo3");
    expect(`${bo3Card5.headline} ${bo3Card5.detail}`).toMatch(/Game 3|Bo3/i);
    expect(`${bo3Card5.headline} ${bo3Card5.detail}`).not.toMatch(/Game 4|Game 5|Games 4–5/i);

    const bo5Brief = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      teamsIndex,
      model,
      matchFormat: "bo5",
    });
    const bo5Card5 = bo5Brief[4];
    expect(bo5Card5.tag).toBe("FEARLESS");
    expect(bo5Card5.drillDown.workspace).toBe("plan");
    expect(ROLES.length).toBe(5);
  });

  it("F2-02 SSoT Regression: unified >=3g comfort across all 220 starters (Live Pressure, Lane H2H, 0 Dumbbell paradoxes, MC thin-pick >=3g, Practice <3g)", () => {
    const allTeams: TeamDossier[] = teamsIndex.teams.map((tc) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${tc.team_id}.json`), "utf-8"))
    );

    let livePressureDrift = 0;
    let h2hComfortDrift = 0;
    let dumbbellParadoxes = 0;
    let mcExtremeTeams = 0;

    for (const tm of allTeams) {
      const pressure = computeLiveFearlessPressure(tm.active_lineup, new Set());
      for (const p of pressure) {
        const expected = countPlayerComfortPicks(tm.active_lineup[p.role]);
        if (p.totalComfort !== expected) livePressureDrift++;
      }

      const oppRef = tm.team_id === lyon.team_id ? c9 : lyon;
      for (const r of ROLES) {
        const h2h = computeLaneH2HReport({
          role: r,
          player: tm.active_lineup[r],
          oppPlayer: oppRef.active_lineup[r],
          model,
          format: "bo5",
        });
        if (h2h.ourProvenTotal !== countPlayerComfortPicks(tm.active_lineup[r])) h2hComfortDrift++;
        if (h2h.oppProvenTotal !== countPlayerComfortPicks(oppRef.active_lineup[r])) h2hComfortDrift++;
      }

      for (const fmt of ["bo3", "bo5"] as const) {
        const rep = computeOpponentTargetDumbbell({
          ourTeam: oppRef,
          oppTeam: tm,
          ourLineup: oppRef.active_lineup,
          oppLineup: tm.active_lineup,
          format: fmt,
          model,
          simulations: 80,
        });
        for (const row of rep.rows) {
          // With zero prior burns, banning at most `rep.banBudget` champs can reduce stage comfort by at most `rep.banBudget`!
          if (row.remainingLate > row.provenComfort) dumbbellParadoxes++;
          if (row.provenComfort - row.remainingLate > rep.banBudget) dumbbellParadoxes++;
        }
      }

      const mc = simulateBo5PoolErosion({
        ourTeam: tm,
        oppTeam: oppRef,
        model,
        simulations: 160,
        format: "bo5",
      });
      if (mc.g45AvgThinPickRiskPct >= 99.5) mcExtremeTeams++;
    }

    expect(livePressureDrift).toBe(0);
    expect(h2hComfortDrift).toBe(0);
    expect(dumbbellParadoxes).toBe(0);
    // Unifying MC off-comfort risk to <3g (matching the >=3g erosion curve) eliminates artificial 99.5%+ saturation
    expect(mcExtremeTeams).toBeLessThanOrEqual(5);

    // Practice Lab (`computeScrimPrescription`) must ONLY recommend genuinely under-practiced (<3 stage games) champions
    const c9Rx = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 400,
      format: "bo5",
    });
    expect(c9Rx.items).toHaveLength(4);
    for (const item of c9Rx.items) {
      expect(item.currentGames, `Practice must not recommend >=3g comfort pick ${item.champion} (${item.currentGames}g)`).toBeLessThan(3);
    }
  }, 30_000);

  it("F2-03 Regression: Vetoing champions purges them from Comfort, Optimal Spend (44-team sweep), Reconcile, Practice Rx & 0-game Stress Delta", () => {
    const loki = c9.active_lineup.mid;
    const overrides: PlayerChampOverrideMap = {
      [playerChampOverrideKey(c9.team_id, loki.player_id, "Orianna")]: "veto",
      [playerChampOverrideKey(c9.team_id, loki.player_id, "Syndra")]: "veto",
    };
    const effective = applyPlayerOverridesToLineup({
      teamId: c9.team_id,
      lineup: c9.active_lineup,
      overrides,
      model,
    });
    for (const fmt of ["bo3", "bo5"] as const) {
      for (const mode of ["comfort_first", "optimal_hungarian"] as const) {
        const plans =
          mode === "optimal_hungarian"
            ? solveOptimalBo5SpendSaveDeny({
                ourTeam: c9,
                oppTeam: lyon,
                model,
                ourLineupOverride: effective,
                oppLineupOverride: lyon.active_lineup,
                format: fmt,
              }).plans
            : autoFillBo5Series("comfort_first", c9, lyon, model, effective, lyon.active_lineup, fmt);
        const midPicks = plans.map((g) => g.ourPicks.mid);
        expect(midPicks).not.toContain("Orianna");
        expect(midPicks).not.toContain("Syndra");
        const issues = lintBo5Series(plans, c9, lyon, model, "en", effective, lyon.active_lineup);
        expect(issues.filter((i) => i.severity === "error")).toHaveLength(0);
      }
    }

    // 44-team Optimal Spend sweep: vetoing top-2 comfort picks on representative roles never leaks back via repair/upgrade passes
    const allTeams: TeamDossier[] = teamsIndex.teams.map((tc) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${tc.team_id}.json`), "utf-8"))
    );
    let optimalVetoLeaks = 0;
    for (const tm of allTeams) {
      const oppRef = tm.team_id === lyon.team_id ? c9 : lyon;
      const ov: PlayerChampOverrideMap = {};
      const vetoedByRole: Record<Role, Set<string>> = {
        top: new Set(),
        jungle: new Set(),
        mid: new Set(),
        bot: new Set(),
        support: new Set(),
      };
      for (const r of ROLES) {
        const pl = tm.active_lineup[r];
        for (const pe of pl.pool.slice(0, 2)) {
          ov[playerChampOverrideKey(tm.team_id, pl.player_id, pe.champion)] = "veto";
          vetoedByRole[r].add(pe.champion);
        }
      }
      const eff = applyPlayerOverridesToLineup({
        teamId: tm.team_id,
        lineup: tm.active_lineup,
        overrides: ov,
        model,
      });
      const opt = solveOptimalBo5SpendSaveDeny({
        ourTeam: tm,
        oppTeam: oppRef,
        model,
        ourLineupOverride: eff,
        oppLineupOverride: oppRef.active_lineup,
        format: "bo5",
      });
      for (const gp of opt.plans) {
        for (const r of ROLES) {
          const ch = gp.ourPicks[r];
          if (ch && vetoedByRole[r].has(ch)) optimalVetoLeaks++;
        }
      }
    }
    expect(optimalVetoLeaks).toBe(0);

    // Direct computeScrimPrescription call (without excludedChampions) must still respect lineup vetoed_champions
    const unplayedTop = Object.values(model.champions)
      .filter((cm) => (cm.active_role_probs.mid ?? 0) >= 0.4 && cm.patch_presence >= 0.08 && !loki.pool.some((p) => p.champion === cm.name))
      .sort((a, b) => b.patch_presence - a.patch_presence)[0];
    expect(unplayedTop).toBeDefined();
    const zeroGameVetoEff = applyPlayerOverridesToLineup({
      teamId: c9.team_id,
      lineup: c9.active_lineup,
      overrides: {
        [playerChampOverrideKey(c9.team_id, loki.player_id, unplayedTop.name)]: "veto",
      },
      model,
    });
    const rxDirect = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineupOverride: zeroGameVetoEff,
      model,
      simulations: 120,
      format: "bo5",
    });
    expect(rxDirect.items.some((it) => it.role === "mid" && it.champion === unplayedTop.name)).toBe(false);

    // 0-game meta veto must still be detected by computePlayerPoolStressDelta (`hasChanges: true`)
    const zeroVetoStress = computePlayerPoolStressDelta({
      side: "our",
      role: "mid",
      ourTeam: c9,
      oppTeam: lyon,
      baselineOurLineup: c9.active_lineup,
      currentOurLineup: zeroGameVetoEff,
      baselineOppLineup: lyon.active_lineup,
      currentOppLineup: lyon.active_lineup,
      format: "bo5",
      model,
      simulations: 80,
    });
    expect(zeroVetoStress.hasChanges).toBe(true);

    // Multi-role same-game veto reconciliation leaves 0 Hard Fearless duplicates and 0 vetoed picks
    const basePlans = autoFillBo5Series("comfort_first", c9, lyon, model, c9.active_lineup, lyon.active_lineup, "bo5");
    const g1Top = basePlans[0].ourPicks.top!;
    const g1Mid = basePlans[0].ourPicks.mid!;
    const multiOv: PlayerChampOverrideMap = {
      [playerChampOverrideKey(c9.team_id, c9.active_lineup.top.player_id, g1Top)]: "veto",
      [playerChampOverrideKey(c9.team_id, c9.active_lineup.mid.player_id, g1Mid)]: "veto",
    };
    const multiEff = applyPlayerOverridesToLineup({
      teamId: c9.team_id,
      lineup: c9.active_lineup,
      overrides: multiOv,
      model,
    });
    const rec = reconcileBo5PlansWithVetoes({
      plans: basePlans,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: multiEff,
      oppLineup: lyon.active_lineup,
      model,
    });
    expect(rec.changed).toBe(true);
    expect(rec.plans[0].ourPicks.top).not.toBe(g1Top);
    expect(rec.plans[0].ourPicks.mid).not.toBe(g1Mid);
    const recErrors = lintBo5Series(rec.plans, c9, lyon, model, "en", multiEff, lyon.active_lineup).filter(
      (i) => i.severity === "error"
    );
    expect(recErrors).toHaveLength(0);
  }, 45_000);

  it("F2-17 & F2-18 Regressions: computeSeriesOutcomeProbs handles bo1 defensively and Maokai BOT emits a single deduplicated off-role red flag", () => {
    // 1. Defensive Bo1 support on computeSeriesOutcomeProbs (never falls through to Bo5!)
    const bo1Out = computeSeriesOutcomeProbs("bo1" as unknown as "bo3", [0.62]);
    expect(bo1Out.reachProbs).toEqual([1]);
    expect(bo1Out.expectedGames).toBeCloseTo(1, 5);
    expect(bo1Out.seriesWinProb).toBeCloseTo(0.62, 5);
    expect(bo1Out.scoreLines.reduce((acc, s) => acc + s.prob, 0)).toBeCloseTo(1, 5);

    // 2. Off-role Bot (Maokai BOT) produces at most ONE off-role red flag for our side (zero duplicate 'Off-role Bot lane' + '1 off-role pick')
    const audit = computeFiveAxisCompAudit({
      ourPicks: ["K'Sante", "Vi", "Orianna", "Maokai", "Nautilus"],
      oppPicks: ["Gnar", "Wukong", "Azir", "Ezreal", "Rell"],
      ourRoleOverrides: { Maokai: "bot", Nautilus: "support" },
      model,
      locale: "en",
    });
    const ourOffRoleFlags = audit.redFlags.filter(
      (f) => f.side === "our" && /off-role/i.test(f.label)
    );
    expect(ourOffRoleFlags).toHaveLength(1);
  });
});
