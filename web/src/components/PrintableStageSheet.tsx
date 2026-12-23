"use client";

import React from "react";
import type { CoachNote } from "@/lib/coach-notes";
import type { CompWinConditionRead, ScrimIntelEntry, StageRule } from "@/lib/pro-coach";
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
  activeSlotType?: "ban" | "pick";
  activeSlotLabel?: string;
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
  coachNotes?: CoachNote[];
  scrimIntel?: ScrimIntelEntry[];
  stageRules?: StageRule[];
  winCondition?: CompWinConditionRead;
  locale: Locale;
}

/**
 * Riot-Compliant 1-Page Printable A4/Letter Stage Reference Sheet (V2: EN/TR + explicit BAN/PICK action labels).
 */
export function PrintableStageSheet({
  ourTeam,
  oppTeam,
  oppLineup,
  gameNumber,
  ourMapSide,
  ourIsFirstPick,
  activeSlotType = "pick",
  activeSlotLabel = "FP P1",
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
  coachNotes = [],
  scrimIntel = [],
  stageRules = [],
  winCondition,
  locale,
}: PrintableStageSheetProps) {
  const burnedSet = new Set(burnedFearless.map((b) => b.champion));
  const reg = oppTeam.coach_dna.active_regime;
  const isTr = locale === "tr";

  const fmtPct = (v: number | null | undefined) =>
    v !== null && v !== undefined ? `${Math.round(v * 100)}%` : "n/a";

  const actionTag =
    activeSlotType === "ban" ? (isTr ? "BAN" : "BAN") : isTr ? "SEÇ" : "PICK";

  return (
    <div className="hidden print:block print:w-full print:bg-white print:text-black print:p-4 print:text-[11px] print:leading-snug">
      <div className="flex items-baseline justify-between border-b-2 border-black pb-2 mb-3">
        <div>
          <h1 className="text-[16px] font-bold tracking-tight">
            {isTr
              ? `D-RIFT SAHNE REFERANS KÂĞIDI — MAÇ ${gameNumber} (HARD FEARLESS)`
              : `D-RIFT STAGE REFERENCE SHEET — GAME ${gameNumber} (HARD FEARLESS)`}
          </h1>
          <div className="font-mono text-[10.5px]">
            {ourTeam.team_name} ({ourMapSide.toUpperCase()} · {ourIsFirstPick ? "1ST PICK FP" : "2ND PICK SP"}) vs{" "}
            {oppTeam.team_name} ({isTr ? "Koç" : "Coach"}: {reg.head_coach})
          </div>
        </div>
        <div className="text-right font-mono text-[10px]">
          <div>{isTr ? "Resmi Sahne Klasörü Kullanımı İçin" : "Printed for Official Stage Binder Use"}</div>
          <div>
            {isTr ? "Draft Öncesi Taban" : "Pre-Draft Base"}: {Math.round(draftEdge.pregameBaseProb * 100)}% ·{" "}
            {isTr ? "Canlı Draft Farkı" : "Draft Delta"}: {draftEdge.netDraftEdgePct >= 0 ? "+" : ""}
            {draftEdge.netDraftEdgePct}%
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-3">
        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            {isTr
              ? `1. Öncelikli Ban & Engelleme Planı (${oppTeam.team_name})`
              : `1. Priority Denials & Pinch Plan vs ${oppTeam.team_name}`}
          </h2>
          <ul className="list-disc pl-4 space-y-1">
            {oppTeam.how_to_win.slice(0, 4).map((c, i) => (
              <li key={i}>
                {c.type === "priority_denial" ? (
                  <>
                    <strong>
                      {isTr ? "Kapat" : "Deny"} {c.champion} ({c.player_name})
                    </strong>
                    : {Math.round((c.with_wr ?? 0) * 100)}% WR ({c.with_k}/{c.with_n}g), −
                    {Math.round((c.wr_drop_when_denied ?? 0) * 100)} pts.
                    {c.when_burned_fallbacks && c.when_burned_fallbacks.length > 0 && (
                      <span>
                        {" "}
                        [{isTr ? "Yedek" : "Fallback"}: {c.when_burned_fallbacks[0].champion}]
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <strong>
                      {isTr ? "Sıkıştır" : "Pinch"} {c.player_name} ({roleLabel(c.role, locale)})
                    </strong>
                    : {c.comfort_count_ge3} {isTr ? "konfor şampiyonu" : "comfort picks"} ({c.key_champions?.join(", ")}).
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            {isTr ? "2. Öz-Analiz (Koruma) & Rakip Koç DNA" : "2. Target-Ban Protection & Opponent Coach DNA"}
          </h2>
          <div className="mb-1.5 font-mono text-[10px]">
            P1 Target Ban {fmtPct(oppTeam.coach_dna.phase1_target_ban_rate)} · P2 Pinch{" "}
            {fmtPct(oppTeam.coach_dna.phase2_role_pinch_rate)} · Post-Loss FP{" "}
            {fmtPct(oppTeam.coach_dna.first_selection_2026.retained_first_pick_rate)}
          </div>
          <ul className="list-disc pl-4 space-y-1">
            {ourTeam.protect_our_picks.slice(0, 3).map((p) => (
              <li key={p.champion}>
                <strong>
                  {isTr ? "Koru" : "Protect"} {p.champion} ({p.player_name})
                </strong>{" "}
                — {Math.round(p.ban_against_rate * 100)}% ({p.banned_against_k}/{p.games_n}g, +
                {Math.round(p.excess_ban_rate * 100)}% vs meta).
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="border border-black p-2 mb-3">
        <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
          {isTr
            ? `3. ${oppTeam.team_name} Kalan Açık Havuzlar (Maç ${gameNumber} — ${burnedFearless.length} Şampiyon Kilitli)`
            : `3. ${oppTeam.team_name} Remaining Unburned Pools (Game ${gameNumber} — ${burnedFearless.length} Champions Burned)`}
        </h2>
        <table className="w-full border-collapse font-mono text-[10px]">
          <tbody>
            {ROLES.map((r) => {
              const pl = oppLineup[r];
              const poolList = pl?.pool ?? [];
              const avail = poolList.filter((p) => !burnedSet.has(p.champion)).slice(0, 6);
              const burned = poolList.filter((p) => burnedSet.has(p.champion));
              return (
                <tr key={r} className="border-b border-gray-300 last:border-b-0">
                  <td className="py-1 font-bold uppercase w-28">
                    {roleLabel(r, locale)} · {pl?.player_name ?? "—"}
                  </td>
                  <td className="py-1">
                    <strong>{isTr ? "AÇIK:" : "OPEN:"}</strong>{" "}
                    {avail.map((a) => `${a.champion}(${a.games}g/${Math.round(a.raw_wr * 100)}%)`).join(", ") || "—"}
                  </td>
                  <td className="py-1 text-gray-600 w-48">
                    {burned.length > 0 && `${isTr ? "KİLİTLİ" : "BURNED"}: ${burned.map((b) => b.champion).join(", ")}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-2">
        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            {isTr
              ? `4. Aktif Tahta & ${activeSlotLabel} (${actionTag}) Önerileri`
              : `4. Active Draft Board & ${activeSlotLabel} (${actionTag}) Calls`}
          </h2>
          <div className="font-mono text-[10px] mb-1.5">
            <div>
              {isTr ? "Bizim Ban" : "Our Bans"}: {ourBans.join(", ") || "—"} | {isTr ? "Seçim" : "Picks"}:{" "}
              {ourPicks.join(", ") || "—"}
            </div>
            <div>
              {isTr ? "Rakip Ban" : "Opp Bans"}: {oppBans.join(", ") || "—"} | {isTr ? "Seçim" : "Picks"}:{" "}
              {oppPicks.join(", ") || "—"}
            </div>
          </div>
          <ul className="list-disc pl-4 space-y-0.5">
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
                <strong>DUO-LOCK ({dt.turnWindow}):</strong> {dt.champA} + {dt.champB} ({dt.games}g,{" "}
                {dt.lift.toFixed(1)}x).
              </li>
            ))}
          </ul>
          {winCondition?.ready && (
            <div className="mt-1.5 border-t border-gray-400 pt-1 text-[10px]">
              <strong>{isTr ? "Kazanma Şartı" : "Win Condition"}:</strong>{" "}
              {winCondition.ourIdentity.label} vs {winCondition.oppIdentity.label} —{" "}
              {winCondition.headline}.
            </div>
          )}
        </div>

        <div className="border border-black p-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1.5">
            {isTr
              ? "5. Sezon 16 Erken Makro (0:55 / 8:00 Grubs) & First Selection"
              : "5. Season 16 Early Macro (0:55 / 8:00 Grubs) & First Selection"}
          </h2>
          <ul className="list-disc pl-4 space-y-1 mb-1.5">
            {macroBullets.map((b, idx) => (
              <li key={idx}>{b}</li>
            ))}
          </ul>
          <div className="border-t border-gray-400 pt-1 font-mono text-[10px]">
            <strong>2026 First Selection:</strong> {fsAdvice.headline} — {fsAdvice.rationale}
          </div>
        </div>
      </div>

      {(coachNotes.length > 0 || scrimIntel.length > 0 || stageRules.length > 0) && (
        <div className="border border-black p-2 mb-2">
          <h2 className="font-bold uppercase text-[11px] border-b border-black pb-1 mb-1">
            {isTr
              ? "6. IF–THEN Karar Ağacı, Scrim İstihbaratı & Koç Notları"
              : "6. IF–THEN Stage Tree, Private Scrim Intel & Pinned Coach Notes"}
          </h2>
          <ul className="list-disc pl-4 space-y-0.5 text-[10.5px]">
            {stageRules.slice(0, 4).map((sr) => (
              <li key={sr.id}>
                <strong>[{isTr ? "EĞER" : "IF"}]</strong> {sr.ifCondition}{" "}
                <strong>→ [{isTr ? "O ZAMAN" : "THEN"}]</strong> {sr.thenAction}
              </li>
            ))}
            {scrimIntel.slice(0, 4).map((si) => (
              <li key={si.id}>
                <strong>
                  [SCRIM {si.threat === "must_ban" ? (isTr ? "MUTLAK BAN" : "MUST-BAN") : isTr ? "RADAR" : "WATCH"}]{" "}
                  {si.playerName} ({roleLabel(si.role, locale)}) — {si.champion}
                </strong>
                {si.note ? `: ${si.note}` : ""}
              </li>
            ))}
            {coachNotes.slice(0, 4).map((n) => (
              <li key={n.id}>
                <strong>[{n.target}]</strong> {n.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="text-[9px] text-gray-600 border-t border-gray-400 pt-1">
        Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect
        the views or opinions of Riot Games or anyone officially involved in producing or managing
        Riot Games properties. Riot Games and all associated properties are trademarks or registered
        trademarks of Riot Games, Inc.
      </div>
    </div>
  );
}
