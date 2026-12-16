"use client";

import React from "react";
import type {
  ActionSuggestion,
  DraftEdgeBreakdown,
  DuoLockThreat,
  FirstSelectionRecommendation,
} from "@/lib/draft-engine";
import { ROLES } from "@/lib/draft-engine";
import type {
  FearlessBurnRecord,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

interface PrintableStageSheetProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  gameNumber: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  burnedFearless: FearlessBurnRecord[];
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  topSuggestions: ActionSuggestion[];
  duoThreats: DuoLockThreat[];
  fsAdvice: FirstSelectionRecommendation;
  macroBullets: string[];
  draftEdge: DraftEdgeBreakdown;
}

/**
 * Riot-Compliant 1-Page Printable A4/Letter Stage Reference Sheet.
 * Hidden on screen (`hidden print:block`), rendered crisp black-on-white when coaches click "Print Stage Sheet".
 */
export function PrintableStageSheet({
  ourTeam,
  oppTeam,
  oppLineup,
  gameNumber,
  ourMapSide,
  ourIsFirstPick,
  burnedFearless,
  ourPicks,
  oppPicks,
  ourBans,
  oppBans,
  topSuggestions,
  duoThreats,
  fsAdvice,
  macroBullets,
  draftEdge,
}: PrintableStageSheetProps) {
  const burnedSet = new Set(burnedFearless.map((b) => b.champion));
  const reg = oppTeam.coach_dna.active_regime;

  return (
    <div className="hidden print:block print:w-full print:bg-white print:text-black print:p-4 print:text-[11px] print:leading-snug">
      {/* Header */}
      <div className="flex items-baseline justify-between border-b-2 border-black pb-2 mb-3">
        <div>
          <h1 className="text-[16px] font-bold tracking-tight">
            DRAFTEDGE STAGE REFERENCE SHEET — GAME {gameNumber} (HARD FEARLESS)
          </h1>
          <div className="font-mono text-[10.5px]">
            {ourTeam.team_name} ({ourMapSide.toUpperCase()} MAP ·{" "}
            {ourIsFirstPick ? "1ST PICK FP" : "2ND PICK SP"}) vs {oppTeam.team_name} (Coach:{" "}
            {reg.head_coach})
          </div>
        </div>
        <div className="text-right font-mono text-[10px]">
          <div>Printed for Official Stage Binder Use</div>
          <div>
            Pre-Game Elo Base: {Math.round(draftEdge.pregameBaseProb * 100)}% · Net Draft Edge:{" "}
            {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
            {draftEdge.netDraftEdgePct}%
          </div>
        </div>
      </div>

      {/* 2-Column Tactical Summary */}
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            1. Priority Bans &amp; Counter Plan vs {oppTeam.team_name}
          </h2>
          <ul className="list-disc pl-4 space-y-1">
            {oppTeam.how_to_win.slice(0, 4).map((c, i) => (
              <li key={i}>
                {c.type === "priority_denial" ? (
                  <>
                    <strong>
                      Deny {c.champion} ({c.player_name})
                    </strong>
                    : {Math.round((c.with_wr ?? 0) * 100)}% WR ({c.with_k}/{c.with_n}g), −
                    {Math.round((c.wr_drop_when_denied ?? 0) * 100)} pts when denied.
                  </>
                ) : (
                  <>
                    <strong>
                      Pinch {c.player_name} ({c.role.toUpperCase()})
                    </strong>
                    : Only {c.comfort_count_ge3} comfort picks ({c.key_champions?.join(", ")}).
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            2. Self-Scout (Protect Our Picks) &amp; Coach DNA
          </h2>
          <div className="mb-1.5 font-mono text-[10px]">
            Opp Coach DNA: P1 Target Ban {Math.round(oppTeam.coach_dna.phase1_target_ban_rate * 100)}% ·
            P2 Pinch {Math.round(oppTeam.coach_dna.phase2_role_pinch_rate * 100)}% · Post-Loss Retains FP{" "}
            {Math.round(oppTeam.coach_dna.first_selection_2026.retained_first_pick_rate * 100)}%
          </div>
          <ul className="list-disc pl-4 space-y-1">
            {ourTeam.protect_our_picks.slice(0, 3).map((p) => (
              <li key={p.champion}>
                <strong>
                  Protect {p.champion} ({p.player_name})
                </strong>{" "}
                — banned against us {Math.round(p.ban_against_rate * 100)}% ({p.banned_against_k}/
                {p.games_n}g).
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Opponent Remaining Unburned Pools by Role */}
      <div className="border border-black p-2 mb-3">
        <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
          3. {oppTeam.team_name} Remaining Unburned Comfort Pools (Game {gameNumber} —{" "}
          {burnedFearless.length} Total Champions Burned)
        </h2>
        <table className="w-full border-collapse font-mono text-[10px]">
          <tbody>
            {ROLES.map((r) => {
              const pl = oppLineup[r];
              const avail = pl.pool.filter((p) => !burnedSet.has(p.champion)).slice(0, 6);
              const burned = pl.pool.filter((p) => burnedSet.has(p.champion));
              return (
                <tr key={r} className="border-b border-gray-300 last:border-b-0">
                  <td className="py-1 font-bold uppercase w-28">
                    {r} · {pl.player_name}
                  </td>
                  <td className="py-1">
                    <strong>OPEN:</strong>{" "}
                    {avail
                      .map((a) => `${a.champion}(${a.games}g/${Math.round(a.raw_wr * 100)}%)`)
                      .join(", ") || "Pool exhausted"}
                  </td>
                  <td className="py-1 text-gray-600 w-48">
                    {burned.length > 0 && `LOCKED: ${burned.map((b) => b.champion).join(", ")}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* IF-THEN Decision Prompts + Duo-Lock Warnings + First Selection + Macro */}
      <div className="grid grid-cols-2 gap-3 mb-2">
        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            4. Active Draft Board &amp; Top IF–THEN Contingency Calls
          </h2>
          <div className="font-mono text-[10px] mb-1.5">
            <div>
              Our Bans: {ourBans.join(", ") || "—"} | Picks: {ourPicks.join(", ") || "—"}
            </div>
            <div>
              Opp Bans: {oppBans.join(", ") || "—"} | Picks: {oppPicks.join(", ") || "—"}
            </div>
          </div>
          <ul className="list-disc pl-4 space-y-0.5">
            {topSuggestions.slice(0, 3).map((s) => (
              <li key={s.champion}>
                <strong>
                  {s.champion} ({s.role.toUpperCase()})
                </strong>
                : {s.reason}
              </li>
            ))}
            {duoThreats.slice(0, 1).map((dt) => (
              <li key={`${dt.champA}-${dt.champB}`}>
                <strong>DUO-LOCK ALERT ({dt.turnWindow}):</strong> {dt.champA} + {dt.champB} ({dt.games}g,{" "}
                {dt.lift.toFixed(1)}x lift).
              </li>
            ))}
          </ul>
        </div>

        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            5. 0–14m Early Macro Plan &amp; Next-Game First Selection
          </h2>
          <ul className="list-disc pl-4 space-y-1 mb-1.5">
            {macroBullets.map((b, idx) => (
              <li key={idx}>{b}</li>
            ))}
          </ul>
          <div className="border-t border-gray-400 pt-1 font-mono text-[10px]">
            <strong>2026 First Selection Call:</strong> {fsAdvice.headline} — {fsAdvice.rationale}
          </div>
        </div>
      </div>

      <div className="text-[9px] text-gray-600 border-t border-gray-400 pt-1">
        Match data is provided by GRID. DraftEdge is not endorsed by Riot Games and does not reflect
        the views or opinions of Riot Games or anyone officially involved in producing or managing
        Riot Games properties.
      </div>
    </div>
  );
}
