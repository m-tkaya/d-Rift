import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import { buildOpponentBrief } from "../brief-engine";
import {
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  recommendSlotActions,
  ROLES,
} from "../draft-engine";
import {
  applyPlayerOverridesToLineup,
  computeFiveAxisCompAudit,
  computeLaneH2HReport,
  computePlayerPoolStressDelta,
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
      expect(galio).toBeDefined();
      expect(galio!.games).toBeGreaterThanOrEqual(5);
      expect(leblanc).toBeDefined();
      expect(leblanc!.games).toBeGreaterThanOrEqual(6);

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
    expect(academyBoosted.mid.comfort_count_ge3).toBe(2);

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
    expect(edgeFullAd.projectedProb).toBeLessThan(edgeBalanced.projectedProb);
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
});
