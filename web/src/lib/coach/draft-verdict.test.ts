import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  computeEloDeconfoundedDraftEdge,
  readEarlyJungle,
  resolveMatchupEra,
  resolveTeamRolesAndFlex,
} from "../draft-engine";
import {
  buildDraftVerdict,
  computeCompWinCondition,
  computeCrossLaneMapPressure,
  computeFiveAxisCompAudit,
  computeLaneMatchupReads,
  formatWinPct,
  legalYourCallChampions,
  recordYourCall,
  scoreYourCalls,
  type YourCallAnswers,
} from "../pro-coach";
import type { DraftModelBundle, TeamDossier } from "../types";

const dataDir = path.resolve(__dirname, "../../../public/data");
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf-8"));
const model: DraftModelBundle = read("draft_model.json");
const c9: TeamDossier = read("teams/47351.json");
const lyon: TeamDossier = read("teams/54198.json");

type DraftGank = Parameters<typeof buildDraftVerdict>[0]["draftGank"];

function verdictFor(ourPicks: string[], oppPicks: string[], opp = lyon, draftGank?: DraftGank) {
  const base = { ourPicks, oppPicks, ourTeam: c9, oppTeam: opp, model, locale: "en" as const };
  const resolve = (picks: string[], team: TeamDossier) =>
    resolveTeamRolesAndFlex(picks, model, team, team.active_lineup, "en").resolvedPicks;
  const lanes = computeLaneMatchupReads({
    ourResolved: resolve(ourPicks, c9),
    oppResolved: resolve(oppPicks, opp),
    ourLineup: c9.active_lineup,
    oppLineup: opp.active_lineup,
    model,
    locale: "en",
  });
  const edge = computeEloDeconfoundedDraftEdge({
    ...base,
    ourLineup: c9.active_lineup,
    oppLineup: opp.active_lineup,
    ourMapSide: "blue",
    ourIsFirstPick: true,
    burnedFearless: new Set(),
    comfortSlider: 50,
    gameNumber: 1,
  });
  const winCondition = computeCompWinCondition(base);
  const fiveAxis = computeFiveAxisCompAudit(base);
  const mapPressure = computeCrossLaneMapPressure(lanes, model, c9, opp, "red");
  const verdict = buildDraftVerdict({
    winCondition,
    fiveAxis,
    structuralRisk: edge.structuralRisk,
    mapPressure,
    earlyJungle: readEarlyJungle(opp),
    draftGank,
    era: resolveMatchupEra(c9, opp),
    oppName: "LYON",
    oppMapSide: "red",
  });
  return { verdict, winCondition, fiveAxis, mapPressure, edge };
}

const FRONT_TO_BACK = ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"];
const FULL_AD = ["Jayce", "Lee Sin", "Zed", "Caitlyn", "Pyke"];

describe("OPUS-14: one draft verdict", () => {
  it("takes the archetype from the win condition and never says which draft is safer", () => {
    const { verdict, winCondition } = verdictFor(FRONT_TO_BACK, FULL_AD);
    expect(verdict.winCondition.archetype).toBe(winCondition.ourIdentity.label);
    expect(JSON.stringify(verdict)).not.toMatch(/safer/i);
  });

  it("puts our structural risk first and does not repeat its reasons below", () => {
    const { verdict, edge } = verdictFor(FULL_AD, FRONT_TO_BACK);
    expect(edge.structuralRisk.ours.level).toBe("SEVERE");
    expect(verdict.biggestRisk).toMatchObject({ source: "structural_risk", level: "SEVERE" });
    expect(verdict.biggestRisk.text).toContain("no AP damage");
    expect(verdict.otherWarnings.filter((w) => w.side === "our" && /armor|full ad|heavy ad/i.test(w.text))).toEqual([]);
  });

  it("shows each kind of warning at most once per side", () => {
    for (const [ours, theirs] of [
      [FULL_AD, FRONT_TO_BACK],
      [FRONT_TO_BACK, FULL_AD],
      [["K'Sante", "Vi", "Orianna", "Ezreal", "Rell"], ["Gnar", "Wukong", "Azir", "Corki", "Rakan"]],
    ]) {
      const { verdict } = verdictFor(ours, theirs);
      const all = [{ side: "our", text: verdict.biggestRisk.text }, ...verdict.otherWarnings];
      for (const topic of [/baron\/dragon burn/i, /frontline|tankless/i, /stacks (armor|MR)/i]) {
        for (const side of ["our", "opp"]) {
          expect(all.filter((w) => w.side === side && topic.test(w.text)).length, `${topic} ${side}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("makes no lane call below 15 tracked first ganks, and prints k/n when it does call", () => {
    const { verdict } = verdictFor(FRONT_TO_BACK, FULL_AD);
    expect(verdict.firstJob.evidence).toMatch(/\d+\/\d+/);
    const thin = { ...lyon, macro: { ...lyon.macro, first_gank_n: 14 } };
    const thinVerdict = verdictFor(FRONT_TO_BACK, FULL_AD, thin).verdict;
    expect(thinVerdict.firstJob.call).not.toMatch(/TOP|MID|BOT/);
    expect(thinVerdict.firstJob.evidence).toContain("14 of the 15 games needed");
  });

  it("never credits a side with Baron control while it is behind on Baron burn", () => {
    const pools = [
      ["Ornn", "K'Sante", "Gnar", "Rumble", "Renekton"],
      ["Sejuani", "Vi", "Maokai", "Nocturne", "Wukong"],
      ["Azir", "Orianna", "Ahri", "Taliyah", "Sylas"],
      ["Jinx", "Ezreal", "Corki", "Kai'Sa", "Varus"],
      ["Braum", "Rell", "Nautilus", "Rakan", "Lulu"],
    ];
    const comps = Array.from({ length: 25 }, (_, i) => pools.map((p, r) => p[(i * (r + 1) + Math.floor(i / 5)) % 5]));
    let behindButOwner = 0;
    for (let i = 0; i < comps.length; i++) {
      for (let j = 0; j < comps.length; j++) {
        if (comps[i].some((c) => comps[j].includes(c))) continue;
        const resolve = (p: string[]) => resolveTeamRolesAndFlex(p, model).resolvedPicks;
        const { baronSiege } = computeCrossLaneMapPressure(
          computeLaneMatchupReads({
            ourResolved: resolve(comps[i]),
            oppResolved: resolve(comps[j]),
            ourLineup: c9.active_lineup,
            oppLineup: lyon.active_lineup,
            model,
            locale: "en",
          }),
          model
        );
        const [ours, theirs] = [baronSiege.metrics[0].ours, baronSiege.metrics[0].opp].map(parseFloat);
        const ownerIsBehind =
          (baronSiege.owner === "ours" && ours < theirs) || (baronSiege.owner === "opp" && theirs < ours);
        if (!ownerIsBehind) continue;
        behindButOwner += 1;
        expect(baronSiege.badge).not.toMatch(/baron/i);
        expect(baronSiege.badge).toContain("Pit Zone & Siege Edge");
      }
    }
    expect(behindButOwner).toBeGreaterThan(0);
  });
});

describe("formatWinPct", () => {
  it("prints whole numbers that always add up to 100", () => {
    for (let i = 0; i <= 1000; i++) {
      const w = formatWinPct(i / 1000);
      expect(w.ourInt + w.oppInt).toBe(100);
    }
    expect(formatWinPct(0.5449, [0.481, 0.604])).toMatchObject({ our: "54%", opp: "46%", band: "48–60%" });
    expect(formatWinPct(0.5).band).toBe("");
  });
});

describe("V6-10: First In-Game Job says what it rests on", () => {
  const job = (draftGank?: DraftGank) => verdictFor(FRONT_TO_BACK, FULL_AD, lyon, draftGank).verdict.firstJob;

  it("is a habit without a draft read, and follows the locked picks with one", () => {
    expect(job().basis).toBe("habit");
    const reads = (["top", "mid", "bot"] as const).map((targetLane) => job({ targetLane, status: "s", detail: "Read" }));
    for (const r of reads) {
      expect(r.basis).toBe("draft");
      expect(r.evidence).toContain("Read");
    }
    expect(new Set(reads.map((r) => r.call)).size).toBe(3);
  });
});

describe("Your Call First scoring", () => {
  const top5 = (...names: string[]) => names.map((champion) => ({ champion }));
  const turns = [
    { seq: 1, actualChampion: "Vi", aiTop5: top5("Vi", "Ahri") },
    { seq: 2, actualChampion: "Azir", aiTop5: top5("Ahri", "Azir") },
    { seq: 3, actualChampion: "Ornn", aiTop5: top5("Gnar", "Jax") },
  ];

  it("scores the coach, the model's one guess and its five guesses on the same turns", () => {
    expect(scoreYourCalls(turns, { 1: "Ahri", 2: "Azir", 3: "Ornn" })).toEqual({ answered: 3, you: 2, aiTop1: 1, aiTop5: 2 });
  });

  it("leaves skipped and unanswered turns out for everyone", () => {
    expect(scoreYourCalls(turns, { 1: null, 2: "Azir" })).toEqual({ answered: 1, you: 1, aiTop1: 0, aiTop5: 1 });
  });

  it("keeps the first answer, so a revisited turn is not scored twice", () => {
    const first: YourCallAnswers = recordYourCall({}, 1, "Ahri");
    expect(recordYourCall(first, 1, "Vi")).toBe(first);
    expect(recordYourCall(recordYourCall({}, 1, null), 1, "Vi")).toEqual({ 1: null });
  });

  it("offers only champions still legal at that turn", () => {
    expect(legalYourCallChampions(["Ahri", "Azir", "Ornn", "Vi"], turns, 1, new Set(["Ornn"]))).toEqual(["Ahri", "Azir"]);
  });
});
