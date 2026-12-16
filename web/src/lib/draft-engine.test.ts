import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  advise2026FirstSelection,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  decodeScenarioFromQuery,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  encodeScenarioToQuery,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
} from "./draft-engine";
import { DICTIONARY } from "./i18n";
import type { DossiersBundle, DraftModelBundle } from "./types";

const dataDir = path.resolve(__dirname, "../../public/data");
const dossiers: DossiersBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "dossiers.json"), "utf-8")
);
const model: DraftModelBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "draft_model.json"), "utf-8")
);

describe("DraftEdge 2026 First-Selection & Fearless Engine", () => {
  it("enforces exact 20-turn FP/SP schedule decoupled from Blue/Red map side", () => {
    // Cloud9 Kia ("47351") on Red Map Side taking First Pick vs LYON ("54198")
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
    // Phase 2 bans: SP bans first!
    expect(sched.slice(12, 16).map((s) => `${s.orderSlot}:${s.type}`)).toEqual([
      "SP:ban",
      "FP:ban",
      "SP:ban",
      "FP:ban",
    ]);
    // Phase 2 picks: SP gets P4 and final counter-pick P5!
    expect(sched.slice(16, 20).map((s) => `${s.orderSlot}:${s.type}`)).toEqual([
      "SP:pick",
      "FP:pick",
      "FP:pick",
      "SP:pick",
    ]);
    expect(sched[0].teamId).toBe("47351");
    expect(sched[19].teamId).toBe("54198");
  });

  it("propagates flex constraints when a dedicated mid is locked alongside a top/mid flex", () => {
    const c9 = dossiers.teams["47351"];
    const step1 = resolveTeamRolesAndFlex(["Aurora"], model, c9);
    expect(step1.openRoleProbs.top).toBeGreaterThan(0.2);
    expect(step1.openRoleProbs.mid).toBeGreaterThan(0.2);

    const step2 = resolveTeamRolesAndFlex(["Aurora", "Orianna"], model, c9);
    const auroraResolved = step2.resolvedPicks.find((p) => p.champion === "Aurora");
    const oriannaResolved = step2.resolvedPicks.find((p) => p.champion === "Orianna");
    expect(oriannaResolved?.primaryRole).toBe("mid");
    expect(auroraResolved?.primaryRole).toBe("top");
    expect(step2.openRoleProbs.mid).toBeLessThan(0.05);
    expect(step2.openRoleProbs.top).toBeLessThan(0.08);
  });

  it("diagnoses target bans and counter-protection setup tells accurately", () => {
    const c9 = dossiers.teams["47351"];
    const openAll = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    // Blaber has 10+ games on Jarvan IV / Nocturne -> Target Ban
    const diagTarget = diagnoseOpponentBan("Jarvan IV", 1, c9.active_lineup, openAll, model);
    expect(["target_comfort", "target_hot"]).toContain(diagTarget.category);
    expect(diagTarget.headline).toContain("Blaber");

    // Poppy ban when nobody on our lineup spams Poppy -> Setup Tell (protects Dash/Dive)
    const diagTell = diagnoseOpponentBan("Poppy", 1, undefined, openAll, model);
    expect(diagTell.category).toBe("setup_tell");
    expect(diagTell.counterAction).toBeTruthy();
  });

  it("detects upcoming double-pick (SP1+SP2) Duo-Lock traps", () => {
    const lyon = dossiers.teams["54198"];
    const sched = build20TurnSchedule("47351", "54198");
    // At step index 6 (FP P1, seq=7), LYON has SP P1 + SP P2 coming immediately next!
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
  });

  it("computes bounded Elo-deconfounded Draft Edge with consistent factor decomposition and Fearless exclusion", () => {
    const c9 = dossiers.teams["47351"];
    const lyon = dossiers.teams["54198"];
    const burned = new Set<string>(["Ezreal", "Lucian", "Rumble"]);

    const edge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: true,
      ourPicks: ["K'Sante", "Jarvan IV", "Orianna"],
      oppPicks: ["Gnar", "Xin Zhao", "Syndra"],
      burnedFearless: burned,
      comfortSlider: 65,
      model,
    });

    expect(edge.projectedProb).toBeGreaterThan(0.05);
    expect(edge.projectedProb).toBeLessThan(0.95);
    const factorSum =
      edge.factorsPct.comfortForm +
      edge.factorsPct.duoSynergy +
      edge.factorsPct.laneCounter +
      edge.factorsPct.compStructure +
      edge.factorsPct.fearlessPoolHealth;
    expect(Math.abs(factorSum - edge.netDraftEdgePct)).toBeLessThan(0.15);

    // Recommendations must NEVER suggest Fearless-burned champions
    const sched = build20TurnSchedule("47351", "54198");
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
    expect(recs.length).toBe(10);
    for (const r of recs) {
      expect(burned.has(r.champion)).toBe(false);
    }

    const fsAdvice = advise2026FirstSelection({
      gameNumber: 4,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      burnedFearless: burned,
      model,
    });
    expect(fsAdvice.options).toHaveLength(3);
  });

  it("round-trips shareable URL scenario state and maintains complete EN/TR i18n parity", () => {
    const sample = {
      our: "47351",
      opp: "54198",
      g: 3,
      side: "red" as const,
      fp: 1 as const,
      acts: ["Olaf", "Vi", "Gnar"],
      burn: [{ champion: "Ezreal", gameNumber: 1, teamId: "47351" }],
      cw: 60,
    };
    const encoded = encodeScenarioToQuery(sample);
    const decoded = decodeScenarioFromQuery(encoded);
    expect(decoded).toEqual(sample);

    const enKeys = Object.keys(DICTIONARY.en).sort();
    const trKeys = Object.keys(DICTIONARY.tr).sort();
    expect(trKeys).toEqual(enKeys);
    for (const k of enKeys) {
      expect(DICTIONARY.en[k as keyof typeof DICTIONARY.en].length).toBeGreaterThan(0);
      expect(DICTIONARY.tr[k as keyof typeof DICTIONARY.tr].length).toBeGreaterThan(0);
    }
  });
});
