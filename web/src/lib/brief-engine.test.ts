import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildOpponentBrief,
  computeFearlessRoleCliff,
  computeLiveFearlessPressure,
  formatBriefMarkdown,
  gradeFromSample,
  normalizeWorkspace,
  resolveDistinctMatchup,
  sanitizeMatchupPair,
  wilsonInterval90,
} from "./brief-engine";
import {
  applyCoachBanDisplayGuard,
  auditProDraftReplay,
  autoFillBo5Series,
  build20TurnSchedule,
  buildBanPlan,
  computeLiveMacroPlanRead,
  detectJungleSideSplitParadox,
  diagnoseOpponentBan,
  lintBo5Series,
  recommendSlotActions,
  ROLES,
} from "./draft-engine";
import { buildSeason16Whiteboard } from "./pro-coach";
import { GLOSSARY, type GlossaryTermId } from "./glossary";
import type { DraftModelBundle, Role, ShowcaseSeries, TeamDossier, TeamsIndexBundle } from "./types";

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
const flyquest: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", "340.json"), "utf-8")
);

// One set of dossiers for the whole file: the 1,892-pair scans then reuse each matchup's ban plan.
let sharedTeams: TeamDossier[] | null = null;
const loadAllTeams = (): TeamDossier[] =>
  (sharedTeams ??= teamsIndex.teams.map((t) =>
    JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${t.team_id}.json`), "utf-8"))
  ));

describe("d-Rift V6 Opponent Brief Engine (P0-1)", () => {
  it("generates all 5 real evidence-backed brief items for Cloud9 Kia vs LYON in EN", () => {
    const items = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    });

    expect(items).toHaveLength(5);
    expect(items.map((i) => i.kind)).toEqual(["ban", "protect", "side", "macro", "fearless"]);

    for (const item of items) {
      expect(item.headline.length).toBeGreaterThan(8);
      expect(item.detail.length).toBeGreaterThan(20);
      expect(item.evidence.n).toBeGreaterThan(0);
      expect(item.evidence.k).toBeGreaterThanOrEqual(0);
      expect(item.evidence.k).toBeLessThanOrEqual(item.evidence.n);
      expect(item.evidence.recentPatches.length).toBeGreaterThan(0);
      expect(item.evidence).not.toHaveProperty("gameLog");
      expect(item.evidence).not.toHaveProperty("receiptIds");
    }
  });

  it("grounds Cloud9 Kia vs LYON claims in exact verified GRID numbers", () => {
    const items = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    });

    const ban = items.find((i) => i.kind === "ban")!;
    // The card is the shared ban plan; Ryze (7W–1L) is next in line and the card says why it is not in the three.
    const plan = buildBanPlan({ ourTeam: c9, oppTeam: lyon, model });
    expect(ban.champions).toEqual(plan.bans.map((b) => b.champion));
    expect(ban.champions).toHaveLength(3);
    expect(ban.detail).toMatch(/Not in the plan: Saint's Ryze \(7W–1L\); next in line, (no clear change|(small|medium|large) (gain|loss))/);
    const dhoklaRumble = lyon.active_lineup.top.pool.find((p) => p.champion === ban.champions[0])!;
    expect(ban.evidence.k).toBe(dhoklaRumble.wins);
    expect(ban.evidence.n).toBe(dhoklaRumble.games);
    const banSide = ban.evidence.splits?.side ?? ban.evidence.splits?.period;
    expect(banSide![0] + banSide![2]).toBe(ban.evidence.k);
    expect(banSide![1] + banSide![3]).toBe(ban.evidence.n);

    const protect = items.find((i) => i.kind === "protect")!;
    expect(protect.champions[0]).toBe("Ezreal");
    expect(protect.evidence.k).toBe(6);
    expect(protect.evidence.n).toBe(32);

    const side = items.find((i) => i.kind === "side")!;
    expect(side.headline).toContain("Red + 1st Pick");
    expect(side.evidence.k).toBe(9);
    expect(side.evidence.n).toBe(12);
    expect(side.evidence.splits).toEqual(lyon.explorer.side_order_matrix.red_fp.splits);

    const macro = items.find((i) => i.kind === "macro")!;
    expect(macro.detail).toContain("72%");
    expect(macro.detail).toContain("49%");
    expect(macro.evidence.k).toBe(44);
    expect(macro.evidence.n).toBe(61);
    const [bk, bn, rk, rn] = macro.evidence.splits!.side!;
    expect([bk + rk, bn + rn]).toEqual([44, 61]);

    const fearless = items.find((i) => i.kind === "fearless")!;
    expect(fearless.headline).toContain("Dhokla");
    expect(fearless.drillDown.workspace).toBe("plan");
  });

  it("handles reversed matchups and alternate teams without fabricated stats", () => {
    const c9VsFly = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: flyquest,
      model,
      teamsIndex,
      locale: "en",
    });
    expect(c9VsFly).toHaveLength(5);
    c9VsFly.forEach((item) => expect(item.evidence.n).toBeGreaterThan(0));

    const lyonVsC9 = buildOpponentBrief({
      ourTeam: lyon,
      oppTeam: c9,
      model,
      teamsIndex,
      locale: "en",
    });
    expect(lyonVsC9).toHaveLength(5);
    lyonVsC9.forEach((item) => expect(item.evidence.n).toBeGreaterThan(0));
  });

  it("computes consistent Fearless cliffs, live pressure, Wilson 90% CI, workspace normalization, and markdown brief", () => {
    const plans = autoFillBo5Series("comfort_first", c9, lyon, model);
    const cliffs = computeFearlessRoleCliff(lyon.active_lineup, plans);
    expect(cliffs).toHaveLength(5);
    for (const c of cliffs) {
      expect(c.byGameRemaining).toHaveLength(5);
      // Remaining comfort count monotonically non-increases across Games 1 -> 5
      for (let i = 1; i < 5; i++) {
        expect(c.byGameRemaining[i]).toBeLessThanOrEqual(c.byGameRemaining[i - 1]);
      }
    }

    const pressure = computeLiveFearlessPressure(
      lyon.active_lineup,
      new Set(["Rumble", "Gnar", "Renekton", "Sion"])
    );
    const topPressure = pressure.find((p) => p.role === "top")!;
    expect(topPressure.remainingComfort).toBe(topPressure.totalComfort - 4);
    expect(topPressure.status).toBe("critical");

    const [lo, hi] = wilsonInterval90(7, 8);
    expect(lo).toBeGreaterThan(0.55);
    expect(hi).toBeLessThan(0.99);
    expect(wilsonInterval90(0, 0)).toEqual([0, 1]);

    expect(normalizeWorkspace("home")).toBe("prep");
    expect(normalizeWorkspace("planner")).toBe("plan");
    expect(normalizeWorkspace("series")).toBe("plan");
    expect(normalizeWorkspace("cockpit")).toBe("draft");
    expect(normalizeWorkspace("proof")).toBe("proof");

    const items = buildOpponentBrief({ ourTeam: c9, oppTeam: lyon, model, teamsIndex, locale: "en" });
    const md = formatBriefMarkdown({
      ourTeam: c9,
      oppTeam: lyon,
      items,
      locale: "en",
      h2h: c9.h2h_by_opp[lyon.team_id],
    });
    expect(md).toContain("Cloud9 Kia vs LYON");
    expect(md).toContain("Ryze");
    expect(md).toContain("Ezreal");
  });

  it("populates aiTop5 on auditProDraftReplay and matches running Top-5 hit count", () => {
    const ssBundle: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const c9Lyon = ssBundle.series.find(
      (s) => s.team1_id === "47351" && s.team2_id === "54198"
    ) ?? ssBundle.series[0];
    const gm = c9Lyon.games[0];
    const audit = auditProDraftReplay({
      game: gm,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: gm.team1_side,
      ourIsFirstPick: gm.first_pick_team_id === c9.team_id,
      burnedFearless: new Set(),
      priorSeriesBans: {},
      comfortSlider: 50,
      model,
      locale: "en",
    });

    expect(audit.turns).toHaveLength(20);
    let hitCount = 0;
    for (const tr of audit.turns) {
      expect(tr.aiTop5).toHaveLength(5);
      const inTop5 = tr.aiTop5.some((p) => p.champion === tr.actualChampion);
      if (inTop5) hitCount++;
      expect(inTop5).toBe(tr.aiRank !== null && tr.aiRank <= 5);
    }
    expect(hitCount).toBe(audit.top5Hits);
  });

  it("provides complete English definitions for every glossary term", () => {
    const keys = Object.keys(GLOSSARY) as GlossaryTermId[];
    expect(keys.length).toBeGreaterThanOrEqual(12);
    for (const k of keys) {
      const entry = GLOSSARY[k];
      expect(entry.shortEn.trim().length).toBeGreaterThan(1);
      expect(entry.descEn.trim().length).toBeGreaterThan(10);
    }
  });

  it("P0-1: C9 FP B1 display guard never recommends banning a C9 starter comfort pick or Brief PROTECT pick", () => {
    const brief = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    });
    const protectChamps = new Set(brief.find((b) => b.kind === "protect")?.champions ?? []);
    const c9ProvenComfort = new Set<string>();
    for (const pl of Object.values(c9.active_lineup)) {
      for (const p of pl.pool) {
        if (p.games >= 3 && p.raw_wr >= 0.5) c9ProvenComfort.add(p.champion);
      }
    }

    const fpB1Slot = build20TurnSchedule(c9.team_id, lyon.team_id)[0];
    const rawRecs = recommendSlotActions({
      slot: fpB1Slot,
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

    // Verify safeToBan is strictly false for our proven comfort (Jarvan IV 10g 70%) & protected pick (Nocturne)
    const rawNocturne = rawRecs.find((r) => r.champion === "Nocturne");
    const rawJ4 = rawRecs.find((r) => r.champion === "Jarvan IV");
    if (rawNocturne) expect(rawNocturne.safeToBan).toBe(false);
    if (rawJ4) expect(rawJ4.safeToBan).toBe(false);

    // Apply live display guard for our ban turn
    const guarded = applyCoachBanDisplayGuard({
      suggestions: rawRecs,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      locale: "en",
      limit: 6,
    });

    expect(guarded.length).toBeGreaterThan(0);
    const top1 = guarded[0];
    expect(c9ProvenComfort.has(top1.champion)).toBe(false);
    expect(protectChamps.has(top1.champion)).toBe(false);
    expect(top1.ownComfortWarning).toBeUndefined();
  });

  it("P1-2: autoFillBo5Series enforces genuine role threshold (>=0.35) or proven starter 3+g winning pocket, never assigns Anivia Top, and linter flags empty slots", () => {
    const isLegalBo5Pick = (team: TeamDossier, role: (typeof ROLES)[number], champ: string) => {
      if ((model.champions[champ]?.active_role_probs[role] ?? 0) >= 0.35) return true;
      const pe = team.active_lineup[role]?.pool.find((p) => p.champion === champ);
      return Boolean(pe && pe.games >= 3 && pe.raw_wr >= 0.5);
    };

    for (const strategy of ["comfort_first", "save_comfort_g45"] as const) {
      for (const [teamA, teamB] of [
        [c9, lyon],
        [c9, flyquest],
        [lyon, c9],
      ] as const) {
        const plans = autoFillBo5Series(strategy, teamA, teamB, model);
        expect(plans).toHaveLength(5);
        for (const gp of plans) {
          for (const r of ROLES) {
            const ourCh = gp.ourPicks[r];
            const oppCh = gp.oppExpected[r];
            if (ourCh) {
              expect(isLegalBo5Pick(teamA, r, ourCh), `${teamA.team_name} ${r} ${ourCh}`).toBe(true);
            }
            if (oppCh) {
              expect(isLegalBo5Pick(teamB, r, oppCh), `${teamB.team_name} ${r} ${oppCh}`).toBe(true);
            }
          }
          expect(gp.ourPicks.top).not.toBe("Anivia");
          expect(gp.oppExpected.top).not.toBe("Anivia");
        }
      }
    }

    // Verify linter flags an unfilled slot when a lane is left blank
    const plansWithBlank = autoFillBo5Series("comfort_first", c9, lyon, model);
    delete plansWithBlank[4].ourPicks.top;
    const issues = lintBo5Series(plansWithBlank, c9, lyon, model, "en");
    expect(issues.some((is) => is.gameNumber === 5 && is.role === "top" && is.id.startsWith("empty-"))).toBe(true);
  });

  it("P1-3: enforces unified evidence grading (>=16 strong, >=8 moderate, <8 low_sample) and guards low-sample 0%-WR opponents (Fuego/Zeu5)", () => {
    expect(gradeFromSample(16)).toBe("strong");
    expect(gradeFromSample(15)).toBe("moderate");
    expect(gradeFromSample(8)).toBe("moderate");
    expect(gradeFromSample(7)).toBe("low_sample");

    const fuegoMeta = teamsIndex.teams.find((tm) => tm.team_name === "Fuego");
    expect(fuegoMeta).toBeDefined();
    const fuego: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${fuegoMeta!.team_id}.json`), "utf-8")
    );
    const zeu5Meta = teamsIndex.teams.find((tm) => tm.team_name.includes("Zeu5"));
    const ourTeamForFuego = zeu5Meta
      ? (JSON.parse(
          fs.readFileSync(path.join(dataDir, "teams", `${zeu5Meta.team_id}.json`), "utf-8")
        ) as TeamDossier)
      : c9;

    const fuegoBrief = buildOpponentBrief({
      ourTeam: ourTeamForFuego,
      oppTeam: fuego,
      model,
      teamsIndex,
      locale: "en",
    });
    const banItem = fuegoBrief.find((i) => i.kind === "ban")!;
    // Must NEVER recommend banning Grell's 0/2 (0% WR) Qiyana!
    expect(banItem.champions).not.toContain("Qiyana");
    expect(banItem.headline).not.toContain("Qiyana");

    const fearlessItem = fuegoBrief.find((i) => i.kind === "fearless")!;
    // Low-sample team (<10 games, 0 comfort picks) must be labeled honestly as low sample, NOT "pool thins by Game 1"
    expect(fearlessItem.headline.toLowerCase()).toContain("low sample");
    expect(fearlessItem.headline.toLowerCase()).not.toContain("thins by game 1");
    expect(fearlessItem.evidence.grade).toBe("low_sample");
  });

  it("Faz 1 P0-1 & P2-2: prevents self-matchups via auto-swap and attaches the secondary champion evidence on combined BAN cards", () => {
    // Selecting current opp as our team cleanly auto-swaps sides instead of producing C9 vs C9
    const swappedOur = resolveDistinctMatchup({
      side: "our",
      nextId: "47351",
      currentOurId: "54198",
      currentOppId: "47351",
      fallbackTeamIds: ["47351", "54198", "340"],
    });
    expect(swappedOur).toEqual({ ourId: "47351", oppId: "54198", swapped: true });

    // Selecting current our as opp team cleanly auto-swaps sides too
    const swappedOpp = resolveDistinctMatchup({
      side: "opp",
      nextId: "47351",
      currentOurId: "47351",
      currentOppId: "54198",
      fallbackTeamIds: ["47351", "54198", "340"],
    });
    expect(swappedOpp).toEqual({ ourId: "54198", oppId: "47351", swapped: true });

    // Duplicate URL/localStorage matchup pairs are always sanitized to two distinct teams
    const sanitized = sanitizeMatchupPair("47351", "47351", ["47351", "54198", "340"]);
    expect(sanitized.ourId).toBe("47351");
    expect(sanitized.oppId).not.toBe("47351");

    // Combined 2-champion BAN card attaches secondaryGroup evidence for the second champion
    const items = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    });
    const ban = items.find((i) => i.kind === "ban")!;
    expect(ban.champions).toHaveLength(3);
    expect(ban.evidence.secondaryGroup).toBeDefined();
    expect(ban.evidence.secondaryGroup?.champion).toBe(ban.champions[1]);
    expect(ban.evidence.secondaryGroup?.splits).toEqual(
      ROLES.flatMap((r) => lyon.active_lineup[r].pool).find((p) => p.champion === ban.champions[1])?.splits
    );
    expect(ban.evidence.secondaryGroup?.totalN).toBeGreaterThan(0);
  });

  it("Prep Fearless brief never prints tautological same-count drop when remG4 === totalComfort", () => {
    const emptyPlans = ([1, 2, 3, 4, 5] as const).map((g) => ({
      gameNumber: g,
      ourPicks: {},
      oppExpected: {},
      notes: "",
    }));
    const savedPlans = autoFillBo5Series("save_comfort_g45", c9, lyon, model);

    for (const plans of [emptyPlans, savedPlans]) {
      const items = buildOpponentBrief({
        ourTeam: c9,
        oppTeam: lyon,
        bo5Plans: plans,
        model,
        teamsIndex,
        locale: "en",
      });
      const fearless = items.find((i) => i.kind === "fearless")!;
      // Must never emit "has 6 proven comfort picks (3+ games), dropping to 6 left by Game 4 and 6 by Game 5"
      expect(fearless.detail).not.toMatch(/has (\d+) proven comfort picks \(3\+ games\), dropping to \1 left by Game 4 and \1 by Game 5/);
    }
  });

  it("Prep Early Game card exposes 1-click 2D Rift Macro Map bridge in EN", () => {
    const enMacro = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    }).find((i) => i.kind === "macro")!;

    expect(enMacro.drillDown.workspace).toBe("scouting");
    expect(enMacro.drillDown.subTab).toBe("macro");
    expect(enMacro.drillDown.label).toContain("2D Rift Macro Map");
  });

  it("buildOpponentBrief produces valid, grounded 5-item briefs with zero NaN across all 44 teams", () => {
    expect(teamsIndex.teams.length).toBe(44);
    for (const card of teamsIndex.teams) {
      const opp: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      );
      const our = opp.team_id === c9.team_id ? lyon : c9;
      const items = buildOpponentBrief({
        ourTeam: our,
        oppTeam: opp,
        model,
        teamsIndex,
        locale: "en",
      });
      expect(items.length, `Brief for ${opp.team_name}`).toBeGreaterThanOrEqual(4);
      for (const item of items) {
        expect(item.headline).not.toContain("NaN");
        expect(item.detail).not.toContain("NaN");
        expect(item.evidence.n, `${opp.team_name} ${item.kind}`).toBeGreaterThan(0);
      }
    }
  });

  it("buildOpponentBrief handles non-mutating self-scout swaps cleanly across Tier-1 & Tier-2", () => {
    const sampleNames = ["Cloud9 Kia", "LYON", "G2 Esports", "Gen.G Esports", "Maryville University"];
    const sampleTeams = sampleNames.map((nm) => {
      const card = teamsIndex.teams.find((t) => t.team_name === nm)!;
      return JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      ) as TeamDossier;
    });

    for (let idx = 0; idx < sampleTeams.length; idx += 1) {
      const our = sampleTeams[idx];
      const opp = sampleTeams[(idx + 1) % sampleTeams.length];
      const beforeOurName = our.team_name;
      const beforeOppName = opp.team_name;

      const enBrief = buildOpponentBrief({
        ourTeam: our,
        oppTeam: opp,
        model,
        teamsIndex,
        locale: "en",
      });
      expect(enBrief.length).toBeGreaterThanOrEqual(4);
      for (const item of enBrief) {
        expect(item.headline).not.toContain("NaN");
        expect(item.headline).not.toContain("undefined");
        expect(item.detail).not.toContain("NaN");
      }

      // Self-scout perspective swaps roles without mutating either dossier object
      const selfBrief = buildOpponentBrief({
        ourTeam: opp,
        oppTeam: our,
        model,
        teamsIndex,
        locale: "en",
      });
      expect(selfBrief.length).toBeGreaterThanOrEqual(4);
      expect(our.team_name).toBe(beforeOurName);
      expect(opp.team_name).toBe(beforeOppName);
    }
  });

  it("never advises denying a 0%-WR side on struggling opponents (Fuego 0-5) and respects 2026 First Selection single-axis rule", () => {
    const fuegoMeta = teamsIndex.teams.find((tm) => tm.team_name === "Fuego");
    if (fuegoMeta) {
      const fuego: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${fuegoMeta.team_id}.json`), "utf-8")
      );
      const fuegoSide = buildOpponentBrief({
        ourTeam: c9,
        oppTeam: fuego,
        model,
        teamsIndex,
        locale: "en",
      }).find((i) => i.kind === "side");
      expect(fuegoSide).toBeDefined();
      expect(fuegoSide!.headline).not.toMatch(/^Deny Fuego/i);
    }

    const lyonSide = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    }).find((i) => i.kind === "side");
    expect(lyonSide).toBeDefined();
    expect(lyonSide!.detail).not.toContain("Force them onto Blue + 2nd Pick");

    // 2026 RoFS red_sp denial check (e.g. G2 Esports 9-2 on Red + 2nd Pick):
    // NEVER advise "Take Blue Side" (that hands opponent Red + 2nd Pick!). Must advise 2nd Pick (or Red Side).
    const g2Meta = teamsIndex.teams.find((tm) => tm.team_name === "G2 Esports");
    if (g2Meta) {
      const g2: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${g2Meta.team_id}.json`), "utf-8")
      );
      const g2Side = buildOpponentBrief({
        ourTeam: c9,
        oppTeam: g2,
        model,
        teamsIndex,
        locale: "en",
      }).find((i) => i.kind === "side");
      expect(g2Side).toBeDefined();
      if (g2Side!.headline.includes("Red + 2nd Pick")) {
        expect(g2Side!.detail).toContain("2nd Pick");
        expect(g2Side!.detail).not.toContain("Take Blue Side");
      }
    }
  });

  it("never recommends <50% WR PROTECT picks across all 44 teams and catches >=20pp Simpson jungle splits (TL, SR)", () => {
    for (const tm of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${tm.team_id}.json`), "utf-8")
      );
      const opp = tm.team_id === lyon.team_id ? c9 : lyon;
      const brief = buildOpponentBrief({
        ourTeam: td,
        oppTeam: opp,
        model,
        teamsIndex,
        locale: "en",
      });
      const protect = brief.find((i) => i.kind === "protect");
      if (protect && protect.champions[0]) {
        const matchProt = td.protect_our_picks.find((p) => p.champion === protect.champions[0]);
        if (matchProt) {
          expect(matchProt.player_wr).toBeGreaterThanOrEqual(0.5);
        }
      }
    }

    const tlCard = teamsIndex.teams.find((t) => t.team_name === "Team Liquid Alienware");
    expect(tlCard).toBeDefined();
    const tl: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${tlCard!.team_id}.json`), "utf-8")
    );
    const tlMacro = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: tl,
      model,
      teamsIndex,
      locale: "en",
    }).find((i) => i.kind === "macro")!;
    // 18/39 vs 12/18 is within noise (z = 1.4): no "switches by side" call, but both counts are shown.
    expect(tlMacro.headline).not.toContain("switches Lv1 start by side");
    expect(tlMacro.detail).toContain("Red: 12/18 top · Blue: 18/39 top");
    // 11/44 vs 38/71 is a real split (z = 3.0).
    const gen = loadAllTeams().find((t) => t.team_name === "Gen.G Esports")!;
    const genMacro = buildOpponentBrief({ ourTeam: c9, oppTeam: gen, model, teamsIndex, locale: "en" }).find(
      (i) => i.kind === "macro"
    )!;
    expect(genMacro.headline).toContain("switches Lv1 start by side");
    expect(genMacro.headline).not.toContain("50/50");
  });

  it("Phase-2 Red-Team regression: 44/44 unified Simpson paradox parity across Prep Brief, Whiteboard & Live Macro (incl. Vivo Keyd Stars)", () => {
    for (const tm of teamsIndex.teams) {
      const opp: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${tm.team_id}.json`), "utf-8")
      );
      const our = tm.team_id === c9.team_id ? lyon : c9;
      const paradox = detectJungleSideSplitParadox(opp);
      const briefMacro = buildOpponentBrief({
        ourTeam: our,
        oppTeam: opp,
        model,
        teamsIndex,
        locale: "en",
      }).find((i) => i.kind === "macro")!;
      const wb = buildSeason16Whiteboard({ oppTeam: opp, oppLineup: opp.active_lineup, locale: "en" });
      const liveNoSide = computeLiveMacroPlanRead({
        oppTeam: opp,
        ourPicks: [],
        oppPicks: [],
        model,
        locale: "en",
      });

      if (paradox) {
        expect(briefMacro.headline, `Brief missed Simpson split for ${opp.team_name}`).not.toContain("50/50");
        expect(wb[0].headline, `Whiteboard Card 1 missed Simpson split for ${opp.team_name}`).toContain("Side-Split");
        expect(
          liveNoSide.bullets.join(" "),
          `LiveMacro(noSide) hid Simpson split for ${opp.team_name}`
        ).toContain("Side-Split");
      } else {
        expect(wb[0].headline, `Whiteboard Card 1 false Simpson split for ${opp.team_name}`).not.toContain("Side-Split");
      }
    }

    // Exactly the splits that survive pulling small sides toward the overall rate.
    const split = loadAllTeams().filter((t) => detectJungleSideSplitParadox(t)).map((t) => t.team_name).sort();
    expect(split).toEqual(["100 Thieves", "Gen.G Esports"]);
    expect(detectJungleSideSplitParadox(loadAllTeams().find((t) => t.team_name === "100 Thieves")!)?.diffPp).toBeGreaterThanOrEqual(20);
  });

  it("MOD B regressions: non-flipping side-split copy (Los Ratones), cross-era duplicate player note (LYON vs 100T Dhokla), and low-sample ban self-protection", () => {
    // 1. Los Ratones starts Top on BOTH sides (80% Blue, 100% Red) -> MUST NOT say "switches Lv1 start by side"
    const lrMeta = teamsIndex.teams.find((t) => t.team_name === "Los Ratones");
    expect(lrMeta).toBeDefined();
    const lr: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${lrMeta!.team_id}.json`), "utf-8")
    );
    const lrMacro = buildOpponentBrief({ ourTeam: c9, oppTeam: lr, model, teamsIndex, locale: "en" }).find(
      (i) => i.kind === "macro"
    )!;
    expect(lrMacro.headline).not.toContain("switches Lv1 start by side");
    expect(lrMacro.headline.toLowerCase()).toContain("top-side");
    expect(lrMacro.detail).toMatch(/Red: \d+\/\d+ top · Blue: \d+\/\d+ top/);

    // 2. Cross-era matchup LYON (2026) vs 100 Thieves (2025) shares Dhokla -> surfaces explicit cross-era overlap note
    const t100Meta = teamsIndex.teams.find((t) => t.team_name === "100 Thieves");
    expect(t100Meta).toBeDefined();
    const t100: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${t100Meta!.team_id}.json`), "utf-8")
    );
    const crossBrief = buildOpponentBrief({ ourTeam: lyon, oppTeam: t100, model, teamsIndex, locale: "en" });
    const banCard = crossBrief.find((i) => i.kind === "ban")!;
    const fearlessCard = crossBrief.find((i) => i.kind === "fearless")!;
    expect(banCard.detail.toLowerCase() + " " + fearlessCard.detail.toLowerCase()).toContain("cross-era");
    expect(banCard.detail + " " + fearlessCard.detail).toContain("Dhokla");

    // 3. Ultra-low-sample opponent (Zeu5 Esports) default patch-OP ban excludes our own top comfort pool
    const zeu5Meta = teamsIndex.teams.find((t) => t.team_name === "Zeu5 Esports");
    expect(zeu5Meta).toBeDefined();
    const zeu5: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${zeu5Meta!.team_id}.json`), "utf-8")
    );
    const ourTopComfort = new Set(
      Object.values(c9.active_lineup).flatMap((pl) =>
        pl.pool.filter((p) => p.games >= 3 && p.raw_wr >= 0.5).slice(0, 3).map((p) => p.champion)
      )
    );
    const zeu5Ban = buildOpponentBrief({ ourTeam: c9, oppTeam: zeu5, model, teamsIndex, locale: "en" }).find(
      (i) => i.kind === "ban"
    )!;
    expect(zeu5Ban.champions.length).toBeGreaterThan(0);
    expect(ourTopComfort.has(zeu5Ban.champions[0])).toBe(false);
  });

  it("Prep Brief BAN card preserves all 3 backups (including <50% pivots), flags high-WR backup danger in plain coach language, and clarifies Protect scope", () => {
    const items = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    });

    const ban = items.find((i) => i.kind === "ban")!;
    // Rumble leads the plan: all 3 recorded pivots stay visible, losing ones included.
    expect(ban.fallbacks?.map((f) => f.champion)).toEqual(["Sion", "K'Sante", "Gnar"]);
    expect(ban.evidence.label).toBe("8W–2L (10 games)");
    expect(ban.detail).toContain("Rumble: Dhokla is 8W–2L on it");
    expect(ban.detail).toMatch(/(no clear change|(small|medium|large) gain) after their best replacement/);
    expect(ban.detail).not.toMatch(/[+−]\d+\.\d%/);
    expect(ban.detail).not.toContain("EB-adj");
    expect(ban.detail).not.toMatch(/\d+pp/);
    expect(ban.detail).toContain("When denied,");
    expect(ban.detail).toContain("Sion (3W–2L, 60% WR)");
    expect(ban.detail).toContain("K'Sante (2W–3L, 40% WR)");

    const protect = items.find((i) => i.kind === "protect")!;
    expect(protect.evidence.label).toBe("Banned 6 of 32 games");
    expect(protect.detail).toContain("Across all opponents");
    expect(protect.detail).not.toMatch(/\d+pp/);

    const macro = items.find((i) => i.kind === "macro")!;
    expect(macro.evidence.label).toContain("Top start: 44 of 61 games");

    const fearless = items.find((i) => i.kind === "fearless")!;
    // V5-06: this lane has a losing comfort pick, so the count is never called "proven".
    expect(fearless.evidence.label).toContain("comfort champs");
    // The games in brackets are the games on those champions, not the player's total.
    const role = fearless.drillDown.role as Role;
    const comfort = lyon.active_lineup[role].pool.filter((p) => p.games >= 3);
    const onThem = comfort.reduce((sum, p) => sum + p.games, 0);
    expect(fearless.evidence.label).toBe(
      `${comfort.length} comfort champs (${onThem} of ${lyon.active_lineup[role].games} games)`
    );
    for (const p of comfort.filter((x) => x.raw_wr < 0.45)) {
      expect(fearless.detail).toContain(`${p.champion} ${p.wins}W–${p.games - p.wins}L`);
    }
  });

  it("Global 1,892-pair Coaching Integrity Gate: 0 BAN/PROTECT contradictions, 0 duplicate Fearless G4/G5 drops, 0 false deep-series favor claims, 0 singular/plural bugs", () => {
    const allTeams = loadAllTeams();
    const totalComfort = (t: TeamDossier) =>
      ROLES.reduce(
        (sum, r) =>
          sum +
          (t.active_lineup[r]?.pool ?? []).filter((p) => p.games >= 3).length,
        0
      );

    for (const our of allTeams) {
      const ourTot = totalComfort(our);
      for (const opp of allTeams) {
        if (our.team_id === opp.team_id) continue;
        const oppTot = totalComfort(opp);
        const brief = buildOpponentBrief({ ourTeam: our, oppTeam: opp, model, teamsIndex, locale: "en" });
        const ban = brief.find((i) => i.kind === "ban");
        const prot = brief.find((i) => i.kind === "protect");
        const fear = brief.find((i) => i.kind === "fearless");

        if (ban && prot) {
          const overlap = ban.champions.filter((c) => prot.champions.includes(c));
          if (overlap.length > 0) {
            expect(ban.headline.startsWith("Contest ")).toBe(true);
          }
        }
        if (fear) {
          const m45 = fear.detail.match(/(\d+) left by Game 4 and (\d+) by Game 5/);
          if (m45) expect(m45[1]).not.toBe(m45[2]);
          const m34 = fear.detail.match(/(\d+) left by Game 3 and (\d+) by Game 4/);
          if (m34) expect(m34[1]).not.toBe(m34[2]);
          const m345 = fear.detail.match(/(\d+) left by Game 3, (\d+) by Game 4, and (\d+) by Game 5/);
          if (m345) {
            expect(m345[1]).not.toBe(m345[2]);
            expect(m345[2]).not.toBe(m345[3]);
          }
          if (fear.detail.includes("dragging the series deep favors")) {
            expect(ourTot).toBeGreaterThanOrEqual(oppTot);
          }
          expect(fear.detail + " " + fear.evidence.label).not.toMatch(
            /\b1 proven comfort picks\b|\b1 comfort picks\b|\b1 proven champs\b/
          );
        }
      }
    }
  }, 120_000);

  it("Dalga 1/2: Ban Intent avoids nonsensical 'WR vs patch ban' phrasing and labels <45% WR as high-volume pick", () => {
    const fullOpen = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    const signals = ["Nocturne", "Vi", "Ezreal"].map((ch) =>
      diagnoseOpponentBan(ch, 1, c9.active_lineup, fullOpen, model, "en")
    );
    expect(signals.length).toBe(3);
    for (const s of signals) {
      expect(s.detail).not.toMatch(/WR vs \d+% global patch ban/i);
      if (/\(4[0-4]% WR|\([0-3]?\d% WR/.test(s.detail)) {
        expect(s.detail).not.toContain("comfort pool");
      }
    }
  });

  it("Whole-Corpus 1,892-Pair Self-Scout Invariant: 0 Card 1/2 duplicates & 0 pronoun leaks", () => {
    const allTeams = loadAllTeams();
    const leakedPronounRe =
      /\bour strongest side\/order edge\b|\bforces them\b|\bdenying their\b|\brespecting their\b|\bTheir softest\b|\bAfter a loss, they\b|\bcompresses their\b/i;

    let pairsChecked = 0;
    let card12Duplicates = 0;
    let pronounLeaks = 0;

    for (const opp of allTeams) {
      for (const us of allTeams) {
        if (opp.team_id === us.team_id) continue;
        pairsChecked++;
        const brief = buildOpponentBrief({
          ourTeam: opp,
          oppTeam: us,
          teamsIndex,
          model,
          locale: "en",
          perspective: "self_scout",
        });
        const card1 = brief.find((b) => b.kind === "ban");
        const card2 = brief.find((b) => b.kind === "protect");
        if (card1 && card2 && card1.champions.length > 0 && card2.champions.length > 0) {
          const c1Set = new Set(card1.champions);
          if (card2.champions.some((ch) => c1Set.has(ch))) {
            card12Duplicates++;
          }
        }
        for (const item of brief) {
          if (leakedPronounRe.test(`${item.headline} ${item.detail}`)) {
            pronounLeaks++;
          }
        }
      }
    }
    expect(pairsChecked).toBe(44 * 43);
    expect(card12Duplicates).toBe(0);
    expect(pronounLeaks).toBe(0);
  }, 120_000);

  it("F-16 Audit Regressions: 0 'opponent'/'you' leaks in Self-Scout, 0 BAN/PROTECT duplicates in Attack Brief (incl. VKS vs SR Annie), and accurate high-sample labels (Fluxo W7M 30g)", () => {
    const allTeams = loadAllTeams();

    // 1. All 1,892 Self-Scout pairs: zero "unless opponent shows this look" or "unless you have" leaks
    let selfOppLeaks = 0;
    for (const opp of allTeams) {
      for (const us of allTeams) {
        if (opp.team_id === us.team_id) continue;
        const brief = buildOpponentBrief({
          ourTeam: opp,
          oppTeam: us,
          teamsIndex,
          model,
          locale: "en",
          perspective: "self_scout",
        });
        for (const item of brief) {
          const txt = `${item.headline} ${item.detail}`;
          if (/\bunless opponent shows\b|\bunless you have\b/i.test(txt)) {
            selfOppLeaks++;
          }
        }
      }
    }
    expect(selfOppLeaks).toBe(0);

    // 2. Attack Brief: VKS vs Shopify Rebellion must NEVER list Annie on both Card 1 (BAN) and Card 2 (PROTECT)
    // and across all 1,892 Attack pairs, non-Contest BAN cards never duplicate Card 2 PROTECT champions
    const vks = allTeams.find((t) => t.team_name === "Vivo Keyd Stars")!;
    const sr = allTeams.find((t) => t.team_name === "Shopify Rebellion")!;
    const vksSr = buildOpponentBrief({ ourTeam: vks, oppTeam: sr, teamsIndex, model, locale: "en" });
    const vksBan = vksSr.find((i) => i.kind === "ban")!;
    const vksProt = vksSr.find((i) => i.kind === "protect")!;
    expect(vksBan.champions.filter((c) => vksProt.champions.includes(c))).toEqual([]);

    let attackDups = 0;
    for (const our of allTeams) {
      for (const opp of allTeams) {
        if (our.team_id === opp.team_id) continue;
        const brief = buildOpponentBrief({ ourTeam: our, oppTeam: opp, teamsIndex, model, locale: "en" });
        const ban = brief.find((i) => i.kind === "ban");
        const prot = brief.find((i) => i.kind === "protect");
        if (ban && prot && !ban.headline.startsWith("Contest ")) {
          if (ban.champions.some((c) => prot.champions.includes(c))) attackDups++;
        }
      }
    }
    expect(attackDups).toBe(0);

    // 3. Fluxo W7M (30 games) must NEVER be tagged "Low sample (30 games)"
    const fluxo = allTeams.find((t) => t.team_name.includes("Fluxo"))!;
    const fluxoBrief = buildOpponentBrief({ ourTeam: c9, oppTeam: fluxo, teamsIndex, model, locale: "en" });
    const fluxoBan = fluxoBrief.find((i) => i.kind === "ban")!;
    expect(fluxoBan.evidence.label).not.toMatch(/Low sample \(30 games\)/i);
    expect(fluxoBan.evidence.grade).not.toBe("low_sample");
  }, 120_000);

  it("F2-06 Self-Scout Perspective Gate: 0 'your' leaks in Bo1 (44/44 teams) & 0 'Opp' / inverted floor-grammar leaks in Bo3/Bo5 (1,892 pairs)", () => {
    const allTeams = loadAllTeams();
    let bo1PronounLeaks = 0;
    let bo5OppPerspectiveLeaks = 0;
    let invertedFloorGrammar = 0;

    for (const tm of allTeams) {
      const oppRef = tm.team_id === lyon.team_id ? c9 : lyon;
      // Bo1 self-scout (oppRef scouting tm)
      const bo1Self = buildOpponentBrief({
        ourTeam: oppRef,
        oppTeam: tm,
        teamsIndex,
        model,
        locale: "en",
        perspective: "self_scout",
        matchFormat: "bo1",
      });
      for (const item of bo1Self) {
        if (/\byour\b|\byou\b/i.test(`${item.headline} ${item.detail}`)) {
          bo1PronounLeaks++;
        }
      }
    }

    for (const our of allTeams) {
      for (const opp of allTeams) {
        if (our.team_id === opp.team_id) continue;
        const bo5Self = buildOpponentBrief({
          ourTeam: opp,
          oppTeam: our,
          teamsIndex,
          model,
          locale: "en",
          perspective: "self_scout",
          matchFormat: "bo5",
        });
        for (const item of bo5Self) {
          const txt = `${item.headline} ${item.detail}`;
          if (/\bOpp\b/.test(txt)) bo5OppPerspectiveLeaks++;
          if (/\d+(?:\.\d+)?%\s+[A-Z][^,.)]*['’]s\s+floor/i.test(txt)) invertedFloorGrammar++;
        }
      }
    }

    expect(bo1PronounLeaks).toBe(0);
    expect(bo5OppPerspectiveLeaks).toBe(0);
    expect(invertedFloorGrammar).toBe(0);
  }, 120_000);
});
