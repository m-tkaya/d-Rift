import type { StructuralRiskSide } from "../draft/comp-audit";
import { resolveWardCall, type EarlyJungleRead, type MatchupEraTimers } from "../draft/macro-read";
import type { MapSide } from "../types";
import type {
  CompWinConditionRead,
  CrossLaneMapPressureRead,
  FiveAxisCompAudit,
} from "./scrim-optimizer";

export interface VerdictWarning {
  side: "our" | "opp";
  text: string;
}

export interface DraftVerdict {
  /** Archetype comes only from `winCondition`, so no second panel can name our comp differently. */
  winCondition: { archetype: string; headline: string; plan: string };
  biggestRisk: {
    source: "structural_risk" | "red_flag" | "opp_threat" | "none";
    level: StructuralRiskSide["level"];
    text: string;
  };
  /** "draft": the locked picks shaped the call. "habit": it is only what the opponent usually does. */
  firstJob: { basis: "draft" | "habit"; call: string; evidence: string };
  /** Every other warning, one per side and topic. The biggest risk is never repeated here. */
  otherWarnings: VerdictWarning[];
}

/** Several panels word the same weakness differently; the topic is what makes two warnings "the same". */
const TOPICS: ReadonlyArray<readonly [string, RegExp]> = [
  ["damage", /\b(full|heavy|4\+|no) (ad|ap)\b|stacks? (armor|mr)|(armor|mr) stack/i],
  ["carry", /0-carry|primary carr/i],
  ["burn", /baron\/dragon burn|tank-shred/i],
  ["offrole", /off-role/i],
  ["frontline", /frontline|tankless|real tank/i],
  ["engage", /engage/i],
  ["cc", /hard cc/i],
  ["sidelane", /side-?lane/i],
  ["range", /out-ranged/i],
  ["river", /river prio/i],
  ["pit", /pit zone/i],
];

function topicOf(text: string): string {
  return TOPICS.find(([, re]) => re.test(text))?.[0] ?? text;
}

/** Red flags arrive as "C9: text"; the verdict row already says whose risk it is. */
function withoutTeamTag(label: string): string {
  return label.replace(/^[^:]{1,24}:\s+/, "");
}

export function buildDraftVerdict(params: {
  winCondition: CompWinConditionRead;
  fiveAxis: FiveAxisCompAudit;
  structuralRisk: { ours: StructuralRiskSide; opp: StructuralRiskSide };
  mapPressure: CrossLaneMapPressureRead;
  earlyJungle: EarlyJungleRead;
  /** Gank target read from the locked picks; null or missing while the jungle and lanes are open. */
  draftGank?: { targetLane: "top" | "mid" | "bot"; status: string; detail: string } | null;
  era: MatchupEraTimers;
  oppName: string;
  oppMapSide?: MapSide;
}): DraftVerdict {
  const { winCondition, fiveAxis, structuralRisk, mapPressure, earlyJungle, draftGank, era, oppName, oppMapSide } = params;

  const ourFlags = fiveAxis.redFlags.filter((f) => f.side === "our");
  const riskTopics = new Set<string>();
  let biggestRisk: DraftVerdict["biggestRisk"];
  if (structuralRisk.ours.level !== "NONE") {
    for (const reason of structuralRisk.ours.reasons) riskTopics.add(topicOf(reason));
    biggestRisk = {
      source: "structural_risk",
      level: structuralRisk.ours.level,
      text: structuralRisk.ours.reasons.join(", "),
    };
  } else if (ourFlags.length > 0) {
    riskTopics.add(topicOf(ourFlags[0].label));
    biggestRisk = { source: "red_flag", level: "NONE", text: withoutTeamTag(ourFlags[0].label) };
  } else {
    const axis = fiveAxis.axes.filter((a) => a.winner === "opp").sort((a, b) => a.delta - b.delta)[0];
    const zone = mapPressure.ready ? mapPressure.zones.find((z) => z.owner === "opp") : undefined;
    biggestRisk = axis
      ? {
          source: "opp_threat",
          level: "NONE",
          text: `${oppName} leads ${axis.label} ${axis.oppScore.toFixed(1)} to ${axis.ourScore.toFixed(1)}`,
        }
      : zone
        ? { source: "opp_threat", level: "NONE", text: `${oppName} has the edge at ${zone.title}` }
        : { source: "none", level: "NONE", text: "No structural weakness found by the coach rules" };
  }

  const otherWarnings: VerdictWarning[] = [];
  const seen = new Set([...riskTopics].map((topic) => `our|${topic}`));
  const add = (side: "our" | "opp", text: string) => {
    const key = `${side}|${topicOf(text)}`;
    if (seen.has(key)) return;
    seen.add(key);
    otherWarnings.push({ side, text });
  };
  for (const flag of fiveAxis.redFlags) add(flag.side, withoutTeamTag(flag.label));
  if (structuralRisk.opp.level !== "NONE") {
    for (const reason of structuralRisk.opp.reasons) add("opp", reason);
  }
  // Advisories are item or target instructions, not weaknesses, so they never share a topic with a flag.
  for (const advisory of fiveAxis.tacticalAdvisories ?? []) {
    const text = withoutTeamTag(advisory.label);
    if (!otherWarnings.some((w) => w.side === advisory.side && w.text === text)) {
      otherWarnings.push({ side: advisory.side, text });
    }
  }

  const lane = earlyJungle.gankLane[oppMapSide ?? "all"];
  return {
    winCondition: {
      archetype: winCondition.ourIdentity.label,
      headline: winCondition.headline,
      plan: winCondition.clashPlan,
    },
    biggestRisk,
    firstJob: {
      basis: draftGank ? "draft" : "habit",
      call: resolveWardCall(era, draftGank?.targetLane ?? lane, null),
      evidence: [earlyJungle.gankSentence || "First gank: no tracked games", draftGank?.detail].filter(Boolean).join(". "),
    },
    otherWarnings,
  };
}
