"use client";

import React from "react";
import type { CoachNote } from "@/lib/coach-notes";
import type {
  CompWinConditionRead,
  RoFsMinimaxSolution,
  ScrimIntelEntry,
  StageRule,
} from "@/lib/pro-coach";
import type {
  ActionSuggestion,
  DraftEdgeBreakdown,
  DuoLockThreat,
  FirstSelectionRecommendation,
} from "@/lib/draft-engine";
import { ROLES } from "@/lib/draft-engine";
import { roleLabel } from "@/lib/i18n";
import type {
  FearlessBurnRecord,
  Locale,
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
  isOurTurn?: boolean;
  activeSlotType?: "ban" | "pick";
  activeSlotLabel?: string;
  burnedFearless: FearlessBurnRecord[];
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  topSuggestions: ActionSuggestion[];
  duoThreats: DuoLockThreat[];
  rofsMinimax?: RoFsMinimaxSolution;
  fsAdvice?: FirstSelectionRecommendation;
  macroBullets: string[];
  draftEdge: DraftEdgeBreakdown;
  coachNotes?: CoachNote[];
  scrimIntel?: ScrimIntelEntry[];
  stageRules?: StageRule[];
  winCondition?: CompWinConditionRead;
  locale: Locale;
}

/**
 * Riot-Compliant 1-Page Printable A4/Letter Stage Reference Sheet (synced with StageWhiteboardModal's RoFS Minimax).
 */
export function PrintableStageSheet({
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  gameNumber,
  ourMapSide,
  ourIsFirstPick,
  isOurTurn = true,
  activeSlotType = "pick",
  activeSlotLabel = "FP P1",
  burnedFearless,
  ourPicks,
  oppPicks,
  ourBans,
  oppBans,
  topSuggestions,
  duoThreats,
  rofsMinimax,
  fsAdvice,
  macroBullets,
  draftEdge,
  coachNotes = [],
  scrimIntel = [],
  stageRules = [],
  winCondition,
  locale,
}: PrintableStageSheetProps) {
  const burnedSet = new Set(burnedFearless.map((b) => b.champion));
  const reg = oppTeam.coach_dna.active_regime;

  const fmtPct = (v: number | null | undefined) =>
    v !== null && v !== undefined ? `${Math.round(v * 100)}%` : "n/a";

  const actionTag = activeSlotType === "ban" ? "BAN" : "PICK";
  const isDraftComplete = ourPicks.length >= 5 && oppPicks.length >= 5;

  // Sub-swap propagation: filter Priority Denials & Target-Ban Protections by active starters.
  // Sort unburned cards ahead of burned ones so deep Fearless sheets lead with live threats.
  const activeOppNames = new Set(
    Object.values(oppLineup)
      .filter(Boolean)
      .map((p) => p.player_name)
  );
  const filteredHowToWin = oppTeam.how_to_win
    .filter((c) => activeOppNames.has(c.player_name))
    .sort((a, b) => {
      const aBurn = a.champion && burnedSet.has(a.champion) ? 1 : 0;
      const bBurn = b.champion && burnedSet.has(b.champion) ? 1 : 0;
      return aBurn - bBurn;
    });
  // Never leak benched/swapped-out starters onto the printed stage sheet
  const printedHowToWin = filteredHowToWin.slice(0, 3);

  const activeOurNames = new Set(
    Object.values(ourLineup)
      .filter(Boolean)
      .map((p) => p.player_name)
  );
  const printedProtects = [...ourTeam.protect_our_picks]
    .filter((p) => activeOurNames.has(p.player_name) && p.player_wr >= 0.5)
    .sort((a, b) => {
      const aBurn = burnedSet.has(a.champion) ? 1 : 0;
      const bBurn = burnedSet.has(b.champion) ? 1 : 0;
      if (aBurn !== bBurn) return aBurn - bBurn;
      return b.ban_against_rate - a.ban_against_rate;
    })
    .slice(0, 3);
  const liveProtectChamps = new Set(
    printedProtects.filter((p) => !burnedSet.has(p.champion)).map((p) => p.champion)
  );

  const printedRules = stageRules.slice(0, 3);
  const printedScrim = scrimIntel.slice(0, 3);
  const printedNotes = coachNotes.slice(0, 2);
  const printedMacro = macroBullets.slice(0, 3);
  const hasSection6 =
    printedRules.length > 0 || printedScrim.length > 0 || printedNotes.length > 0;

  return (
    <div className="hidden print:block print:w-full print:bg-white print:text-black print:p-2.5 print:text-[10px] print:leading-tight space-y-1.5">
      <div className="flex items-baseline justify-between border-b-2 border-black pb-1 break-inside-avoid">
        <div>
          <h2 className="text-[14px] font-bold tracking-tight">
            D-RIFT STAGE REFERENCE SHEET — GAME {gameNumber} (HARD FEARLESS)
          </h2>
          <div className="font-mono text-[9.5px]">
            {ourTeam.team_name} ({ourMapSide.toUpperCase()} · {ourIsFirstPick ? "1ST PICK FP" : "2ND PICK SP"}) vs{" "}
            {oppTeam.team_name} (Coach: {reg.head_coach})
          </div>
        </div>
        <div className="text-right font-mono text-[9.5px]">
          <div>Printed for Official Stage Binder Use</div>
          <div>
            Pre-Draft Base: {Math.round(draftEdge.pregameBaseProb * 100)}% · Draft Delta:{" "}
            {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
            {draftEdge.netDraftEdgePct}%
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 break-inside-avoid">
        <div className="border border-black p-1.5 break-inside-avoid">
          <h2 className="font-bold uppercase text-[10px] border-b border-black pb-0.5 mb-1">
            1. Priority Denials & Pinch Plan vs {oppTeam.team_name}
          </h2>
          {printedHowToWin.length > 0 ? (
            <ul className="list-disc pl-3.5 space-y-0.5">
              {printedHowToWin.map((c, i) => {
                const isBurned = Boolean(c.champion && burnedSet.has(c.champion));
                const isContestedOwnProtect = Boolean(c.champion && liveProtectChamps.has(c.champion));
                const activeFallback = c.when_burned_fallbacks?.find(
                  (fb) => !burnedSet.has(fb.champion)
                );
                return (
                <li key={i} className={isBurned ? "line-through text-gray-500" : undefined}>
                  {c.type === "priority_denial" ? (
                    <>
                      <strong>
                        {isContestedOwnProtect ? "Contested (FP1 / Flex)" : "Deny"} {c.champion} ({c.player_name})
                      </strong>
                      {isBurned && <span className="font-mono font-bold"> [BURNED]</span>}
                      : {Math.round((c.with_wr ?? 0) * 100)}% WR ({c.with_k}/{c.with_n} games), −
                      {Math.round((c.wr_drop_when_denied ?? 0) * 100)} pts.
                      {activeFallback && (
                        <span>
                          {" "}
                          [Fallback: {activeFallback.champion}]
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <strong>
                        Pinch {c.player_name} ({roleLabel(c.role, locale)})
                      </strong>
                      : {c.comfort_count_ge3} comfort picks ({c.key_champions?.slice(0, 3).join(", ")}).
                    </>
                  )}
                </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-[9.5px] text-gray-700">
              No outlier denial cards for active starters — focus on Phase-2 open-role pinches.
            </div>
          )}
        </div>

        <div className="border border-black p-1.5 break-inside-avoid">
          <h2 className="font-bold uppercase text-[10px] border-b border-black pb-0.5 mb-1">
            2. Target-Ban Protection & Opponent Coach DNA
          </h2>
          <div className="mb-1 font-mono text-[9.5px]">
            P1 Target Ban {fmtPct(oppTeam.coach_dna.phase1_target_ban_rate)} · P2 Pinch{" "}
            {fmtPct(oppTeam.coach_dna.phase2_role_pinch_rate)} · Post-Loss FP{" "}
            {fmtPct(oppTeam.coach_dna.first_selection_2026.retained_first_pick_rate)}
          </div>
          {printedProtects.length > 0 ? (
            <ul className="list-disc pl-3.5 space-y-0.5">
              {printedProtects.map((p) => {
                const isBurned = burnedSet.has(p.champion);
                return (
                <li key={`${p.champion}-${p.player_name}`} className={isBurned ? "line-through text-gray-500" : undefined}>
                  <strong>
                    Protect {p.champion} ({p.player_name})
                  </strong>
                  {isBurned && <span className="font-mono font-bold"> [BURNED]</span>}{" "}
                  — {Math.round(p.ban_against_rate * 100)}% ({p.banned_against_k}/{p.games_n} games, +
                  {Math.round(p.excess_ban_rate * 100)}% vs meta).
                </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-[9.5px] text-gray-700">
              No extreme target-ban outliers against active starters.
            </div>
          )}
        </div>
      </div>

      <div className="border border-black p-1.5 break-inside-avoid">
        <h2 className="font-bold uppercase text-[10px] border-b border-black pb-0.5 mb-1">
          3. {oppTeam.team_name} Remaining Unburned Pools (Game {gameNumber} — {burnedFearless.length} Champions Burned)
        </h2>
        <table className="w-full border-collapse font-mono text-[9.5px]">
          <tbody>
            {ROLES.map((r) => {
              const pl = oppLineup[r];
              const poolList = pl?.pool ?? [];
              const avail = poolList.filter((p) => !burnedSet.has(p.champion)).slice(0, 5);
              const burned = poolList.filter((p) => burnedSet.has(p.champion));
              return (
                <tr key={r} className="border-b border-gray-300 last:border-b-0">
                  <td className="py-0.5 pr-1 font-bold uppercase w-28">
                    {roleLabel(r, locale)} · {pl?.player_name ?? "—"}
                  </td>
                  <td className="py-0.5 pr-1">
                    <strong>OPEN:</strong>{" "}
                    {avail.map((a) => `${a.champion} (${a.games} ${a.games === 1 ? "game" : "games"}/${Math.round(a.raw_wr * 100)}%)`).join(", ") || "—"}
                  </td>
                  <td className="py-0.5 text-gray-600 w-44">
                    {burned.length > 0 && `BURNED: ${burned.slice(0, 4).map((b) => b.champion).join(", ")}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-2 break-inside-avoid">
        <div className="border border-black p-1.5 break-inside-avoid">
          <h2 className="font-bold uppercase text-[10px] border-b border-black pb-0.5 mb-1">
            {isDraftComplete
              ? "4. Active Draft Board — Draft Complete (20/20 locked)"
              : `4. Active Draft Board & ${activeSlotLabel} (${isOurTurn ? `Our ${actionTag}` : `Predicted Opp ${actionTag}`}) Calls`}
          </h2>
          <div className="font-mono text-[9.5px] mb-1">
            <div>
              Our Bans: {ourBans.join(", ") || "—"} | Picks: {ourPicks.join(", ") || "—"}
            </div>
            <div>
              Opp Bans: {oppBans.join(", ") || "—"} | Picks: {oppPicks.join(", ") || "—"}
            </div>
          </div>
          {isDraftComplete ? (
            <div className="font-mono text-[9.5px] font-bold">
              Draft Complete (20/20 locked) — all 10 bans and 10 picks finalized for Game {gameNumber}.
            </div>
          ) : (
            <ul className="list-disc pl-3.5 space-y-0.5">
              {topSuggestions.slice(0, 3).map((s) => (
                <li key={s.champion}>
                  <strong>
                    [{actionTag}] {s.champion} ({roleLabel(s.role, locale)})
                  </strong>
                  : {s.reason}
                </li>
              ))}
              {duoThreats.slice(0, 1).map((dt) => (
                <li key={`${dt.champA}-${dt.champB}`}>
                  <strong>DUO-LOCK ({dt.turnWindow}):</strong> {dt.champA} + {dt.champB} ({dt.games} {dt.games === 1 ? "game" : "games"},{" "}
                  {dt.lift.toFixed(1)}x).
                </li>
              ))}
            </ul>
          )}
          {winCondition?.ready && (
            <div className="mt-1 border-t border-gray-400 pt-0.5 text-[9.5px]">
              <strong>Win Condition:</strong>{" "}
              {winCondition.ourIdentity.label} vs {winCondition.oppIdentity.label} —{" "}
              {winCondition.headline}.
            </div>
          )}
        </div>

        <div className="border border-black p-1.5 break-inside-avoid">
          <h2 className="font-bold uppercase text-[10px] border-b border-black pb-0.5 mb-1">
            {oppTeam.has_2026 === false
              ? "5. Season 15 Macro (1:30 Camps · 3:30 Scuttle · 6:00/8:00 Grubs · 20:00 Atakhan · 25:00 Baron)"
              : "5. Season 16 Early Macro (0:55 Camps · 2:55 Scuttle · 8:00 Grubs · 15:00 Herald · 20:00 Baron)"}
          </h2>
          <ul className="list-disc pl-3.5 space-y-0.5 mb-1">
            {printedMacro.map((b, idx) => (
              <li key={idx}>{b}</li>
            ))}
          </ul>
          <div className="border-t border-gray-400 pt-0.5 font-mono text-[9.5px]">
            {ourTeam.has_2026 === false && oppTeam.has_2026 === false ? (
              <>
                <strong>2025 Era Ruleset (Blue = 1st Pick):</strong>{" "}
                Classic side selection — 2026 First Selection (Red+FP / Blue+SP) does not apply to 2025 splits.
              </>
            ) : (
              <>
                <strong>2026 First Selection (RoFS Minimax):</strong>{" "}
                {rofsMinimax ? (
                  <>
                    {rofsMinimax.recommended.choiceLabel} (
                    {(rofsMinimax.recommended.ourMinimaxProb * 100).toFixed(1)}% Worst-Case Win%) —{" "}
                    {rofsMinimax.recommended.oppCounterLabel} →{" "}
                    {rofsMinimax.recommended.resultingCellLabel}
                  </>
                ) : fsAdvice ? (
                  <>
                    {fsAdvice.headline} — {fsAdvice.rationale}
                  </>
                ) : (
                  "—"
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {hasSection6 && (
        <div className="border border-black p-1.5 break-inside-avoid">
          <h2 className="font-bold uppercase text-[10px] border-b border-black pb-0.5 mb-1">
            6. IF–THEN Stage Tree, Private Scrim Intel & Pinned Coach Notes
          </h2>
          <div className="grid grid-cols-2 gap-2 text-[9.5px]">
            <div>
              {printedRules.length > 0 ? (
                <ul className="list-disc pl-3.5 space-y-0.5">
                  {printedRules.map((sr) => (
                    <li key={sr.id}>
                      <strong>[IF]</strong> {sr.ifCondition}{" "}
                      <strong>→ [THEN]</strong> {sr.thenAction}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-gray-600">No IF–THEN stage rules set.</div>
              )}
            </div>
            <div>
              {printedScrim.length > 0 || printedNotes.length > 0 ? (
                <ul className="list-disc pl-3.5 space-y-0.5">
                  {printedScrim.map((si) => (
                    <li key={si.id}>
                      <strong>
                        [SCRIM {si.threat === "must_ban" ? "MUST-BAN" : "WATCH"}]{" "}
                        {si.playerName} ({roleLabel(si.role, locale)}) — {si.champion}
                      </strong>
                      {si.note ? `: ${si.note}` : ""}
                    </li>
                  ))}
                  {printedNotes.map((n) => (
                    <li key={n.id}>
                      <strong>[{n.target}]</strong> {n.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-gray-600">No private scrim reads or pinned notes.</div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="text-[8.5px] text-gray-600 border-t border-gray-400 pt-0.5 break-inside-avoid">
        Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect
        the views or opinions of Riot Games or anyone officially involved in producing or managing
        Riot Games properties. Riot Games and all associated properties are trademarks or registered
        trademarks of Riot Games, Inc.
      </div>
    </div>
  );
}
