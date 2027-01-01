import { AlertTriangle } from "lucide-react";
import { isWinPctSupported } from "@/lib/draft/comp-audit";
import type { DraftEdgeBreakdown } from "@/lib/draft-engine";
import { getTeamTag } from "../TacticalPrimitives";
import type { TeamDossier } from "@/lib/types";

const unseenPicks = (risk: DraftEdgeBreakdown["structuralRisk"]) =>
  [...(risk.ours.unseenRoles ?? []), ...(risk.opp.unseenRoles ?? [])].join(", ");

interface Props {
  draftEdge: Pick<DraftEdgeBreakdown, "structuralRisk" | "coachRule">;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
}

function activeRisks({ draftEdge, ourTeam, oppTeam }: Props) {
  return [
    { key: "ours", tag: getTeamTag(ourTeam.team_name), risk: draftEdge.structuralRisk.ours },
    { key: "opp", tag: getTeamTag(oppTeam.team_name), risk: draftEdge.structuralRisk.opp },
  ].filter((r) => r.risk.level !== "NONE");
}

/**
 * SEVERE on either side: the Win% steps back and the coach rule leads. The model's number never changes;
 * screens print "No data" in its place when a pick has no pro game in its role.
 */
export function hasSevereCompRisk(draftEdge: Props["draftEdge"]): boolean {
  return draftEdge.structuralRisk.ours.level === "SEVERE" || draftEdge.structuralRisk.opp.level === "SEVERE";
}

/** Sits beside the Win% badge so nobody reads a learned Win% as "Full-AD is fine". */
export function StructuralRiskBadge({ compact = false, ...props }: Props & { compact?: boolean }) {
  return (
    <>
      {activeRisks(props).map(({ key, tag, risk }) => (
        <span
          key={key}
          role="alert"
          data-testid={`structural-risk-${key}`}
          title={`${risk.reasons.join(", ")}. Hand-set coach rule, not learned from data.`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626] bg-[#DC2626] px-2.5 py-1 text-[12px] font-bold text-white"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {tag} · Coach Rule: {risk.level}
            {compact ? "" : " comp risk"} ·{" "}
            {isWinPctSupported(props.draftEdge.structuralRisk)
              ? "Win% ignores comp flaws"
              : `no pro game with ${unseenPicks(props.draftEdge.structuralRisk)}`}
          </span>
        </span>
      ))}
    </>
  );
}

/** Detail rows: what fired and how far the rule moves suggestion order. */
export function StructuralRiskNote({ tone = "light", ...props }: Props & { tone?: "light" | "dark" }) {
  const risks = activeRisks(props);
  if (risks.length === 0) return null;
  const guard = props.draftEdge.coachRule.compGuardPct;
  return (
    <div
      data-testid="structural-risk-note"
      className={`rounded-xl border p-2.5 text-[12px] space-y-1 ${
        tone === "dark"
          ? "border-[#F43F5E]/45 bg-[#F43F5E]/10 text-[#FECDD3]"
          : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
      }`}
    >
      {risks.map(({ key, tag, risk }) => (
        <div key={key}>
          <strong>
            Structural Risk: {risk.level} (Coach Rule) · {tag}
          </strong>{" "}
          {risk.reasons.join(", ")}
        </div>
      ))}
      <div className="tabular-nums">
        Comp Guard shifts suggestion ranking by {guard >= 0 ? "+" : "−"}
        {Math.abs(guard).toFixed(1)} points. It is not in Win%.
      </div>
    </div>
  );
}
