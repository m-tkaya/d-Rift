"use client";

import React, { memo, useEffect, useState } from "react";
import { ArrowRight, ChevronDown, Compass, ShieldAlert, Sparkles, Swords } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { roleLabel } from "@/lib/i18n";
import type { RolePriorityAdvisorReport } from "@/lib/pro-coach";
import type { DraftModelBundle, Locale, Role } from "@/lib/types";

interface RolePriorityCardProps {
  report: RolePriorityAdvisorReport;
  canQuickPick: boolean;
  onLockChampion: (champion: string) => void;
  model: DraftModelBundle;
  locale: Locale;
}

export const RolePriorityCard = memo(function RolePriorityCard({
  report,
  canQuickPick,
  onLockChampion,
  model,
  locale,
}: RolePriorityCardProps) {
  const isTr = locale === "tr";
  const [expanded, setExpanded] = useState(true);
  const [selectedRole, setSelectedRole] = useState<Role>(report.recommendedRole);

  useEffect(() => {
    setSelectedRole(report.recommendedRole);
  }, [report.recommendedRole, report.slotLabel]);

  const activeOpt =
    report.options.find((o) => o.role === selectedRole) ?? report.options[0];
  if (!activeOpt) return null;

  const isOurPerspective = report.perspective === "our";

  const verdictBadgeCls = (v: "lock_now" | "strong" | "delay_counter") =>
    v === "lock_now"
      ? "border-[#10B981]/40 bg-[#10B981]/16 text-[#6EE7B7]"
      : v === "delay_counter"
        ? "border-amber-400/40 bg-amber-500/16 text-amber-200"
        : "border-[#38BDF8]/35 bg-[#38BDF8]/14 text-[#7DD3FC]";

  return (
    <div
      data-testid="role-priority-card"
      className={`obsidian-stage rounded-2xl border px-3.5 py-2.5 space-y-2.5 text-[11.5px] ${
        isOurPerspective
          ? "border-[#38BDF8]/30"
          : "border-[#F43F5E]/35"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide shrink-0 ${
              isOurPerspective
                ? "border-[#38BDF8]/35 bg-[#38BDF8]/15 text-[#7DD3FC]"
                : "border-[#FB7185]/35 bg-[#F43F5E]/16 text-[#FDA4AF]"
            }`}
          >
            <Compass className="h-3 w-3" />
            <span>
              {isOurPerspective
                ? isTr
                  ? "Rol Önceliği & Karşı Hamle"
                  : "Role Priority & Counter-Reply"
                : isTr
                  ? "Rakip Rol Önceliği & Cevabımız"
                  : "Opp Role Priority & Our Answer"}
            </span>
          </span>
          <span className="text-[#E2E8F0] font-medium truncate">{report.headline}</span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-[#CBD5E1] hover:bg-white/[0.12] hover:text-white cursor-pointer shrink-0"
        >
          <span>{expanded ? (isTr ? "Daralt" : "Hide") : isTr ? "Detay" : "Expand"}</span>
          <ChevronDown
            className={`h-3 w-3 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {/* Open-Role Comparison Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {report.options.map((opt, idx) => {
          const isSelected = opt.role === activeOpt.role;
          return (
            <button
              key={opt.role}
              type="button"
              onClick={() => {
                setSelectedRole(opt.role);
                setExpanded(true);
              }}
              aria-pressed={isSelected}
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-left cursor-pointer ${
                isSelected
                  ? isOurPerspective
                    ? "border-[#38BDF8]/70 bg-[#38BDF8]/16 text-white shadow-xs"
                    : "border-[#FB7185]/70 bg-[#F43F5E]/18 text-white shadow-xs"
                  : "border-white/[0.09] bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.08]"
              }`}
            >
              <span className="font-mono text-[9.5px] font-bold text-[#94A3B8]">
                #{idx + 1}
              </span>
              <span className="font-mono text-[10px] font-bold uppercase text-[#7DD3FC]">
                {roleLabel(opt.role, locale)}
              </span>
              <ChampAvatar
                name={opt.champion}
                ddKey={opt.ddKey}
                size="xs"
                className="!h-4 !w-4 shrink-0"
              />
              <span className="font-semibold text-white">{opt.champion}</span>
              <span
                className={`rounded border px-1 py-px font-mono text-[9px] font-bold ${verdictBadgeCls(opt.verdict)}`}
              >
                {opt.verdict === "lock_now"
                  ? isTr
                    ? "ŞİMDİ"
                    : "NOW"
                  : opt.verdict === "delay_counter"
                    ? isTr
                      ? "ERTELE"
                      : "DELAY"
                    : isTr
                      ? "İYİ"
                      : "OK"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Focused Open-Role Tactical Readout: Best Pick -> Enemy Counter/Reply -> Unlocked Combo */}
      {expanded && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1.5 border-t border-white/[0.07]">
          {/* Col 1: Recommended Pick for Selected Role */}
          <div className="rounded-xl border border-white/[0.08] bg-black/30 px-2.5 py-2 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <ChampAvatar name={activeOpt.champion} ddKey={activeOpt.ddKey} size="xs" />
                <span className="font-bold text-white truncate">
                  {roleLabel(activeOpt.role, locale)}: {activeOpt.champion}
                </span>
              </div>
              {canQuickPick && (
                <button
                  type="button"
                  onClick={() => onLockChampion(activeOpt.champion)}
                  className="tactical-btn shrink-0 rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-[#0E1014] hover:bg-[#E2E8F0] cursor-pointer"
                >
                  {isTr ? "Seç" : "Pick"}
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-[#94A3B8]">
              <span>
                {activeOpt.playerName}{" "}
                {activeOpt.playerGames > 0
                  ? `${activeOpt.playerGames}${isTr ? "m" : "g"}${
                      activeOpt.playerWrPct !== null
                        ? isTr
                          ? ` (%${activeOpt.playerWrPct})`
                          : ` (${activeOpt.playerWrPct}%)`
                        : ""
                    }`
                  : isTr
                    ? "0m · Meta"
                    : "0g · Meta"}
              </span>
              <span>·</span>
              <span>
                {isTr ? `Kör %${activeOpt.blindSafetyPct}` : `Blind ${activeOpt.blindSafetyPct}%`}
              </span>
              {activeOpt.isFlex && (
                <span className="rounded bg-[#A78BFA]/20 px-1 text-[9px] font-bold text-[#DDD6FE]">
                  FLEX
                </span>
              )}
            </div>
            <p className="text-[10.5px] leading-snug text-[#CBD5E1]">{activeOpt.whyNow}</p>
            {activeOpt.warning && (
              <div className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                <ShieldAlert className="h-3 w-3 shrink-0" />
                <span>{activeOpt.warning}</span>
              </div>
            )}
          </div>

          {/* Col 2: Predicted Counter / Response */}
          <div className="rounded-xl border border-white/[0.08] bg-black/30 px-2.5 py-2 space-y-1">
            <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#FDA4AF]">
              <Swords className="h-3 w-3" />
              <span>
                {isOurPerspective
                  ? isTr
                    ? "Bunu Alırsak Rakip Ne Yapar?"
                    : "Likely Opponent Reply"
                  : isTr
                    ? "Alırsa Bizim En İyi Cevabımız"
                    : "Our Best Immediate Counter"}
              </span>
            </div>
            {activeOpt.enemyReply ? (
              <>
                <div className="flex items-center gap-1.5">
                  <ChampAvatar
                    name={activeOpt.enemyReply.champion}
                    ddKey={model.champions[activeOpt.enemyReply.champion]?.dd_key}
                    size="xs"
                    className="!h-4 !w-4 shrink-0"
                  />
                  <span className="font-bold text-white">{activeOpt.enemyReply.champion}</span>
                  <span className="font-mono text-[9.5px] uppercase text-[#94A3B8]">
                    ({roleLabel(activeOpt.enemyReply.role, locale)} · {activeOpt.enemyReply.playerName})
                  </span>
                </div>
                <p className="text-[10.5px] leading-snug text-[#CBD5E1]">
                  {activeOpt.enemyReply.detail}
                </p>
              </>
            ) : (
              <p className="text-[10.5px] text-[#94A3B8]">
                {isTr
                  ? "Doğrudan tehdit eden açık koridor counter'ı bulunmuyor — güvenli seçim."
                  : "No open direct lane counter threat — clean lock."}
              </p>
            )}
          </div>

          {/* Col 3: Combo & Next-Turn Follow-Up */}
          <div className="rounded-xl border border-white/[0.08] bg-black/30 px-2.5 py-2 space-y-1">
            <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#6EE7B7]">
              <Sparkles className="h-3 w-3" />
              <span>
                {isOurPerspective
                  ? isTr
                    ? "Açtığı Kombo & Sonraki Hamle"
                    : "Unlocked Combo & Follow-Up"
                  : isTr
                    ? "Rakibin Kuracağı Kombo"
                    : "Combo It Unlocks For Them"}
              </span>
            </div>
            {activeOpt.comboPlan ? (
              <div className="space-y-1">
                {activeOpt.comboPartnerChamp && (
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-white">
                    <span>{activeOpt.champion}</span>
                    <ArrowRight className="h-3 w-3 text-[#34D399]" />
                    <ChampAvatar
                      name={activeOpt.comboPartnerChamp}
                      ddKey={model.champions[activeOpt.comboPartnerChamp]?.dd_key}
                      size="xs"
                      className="!h-4 !w-4 shrink-0"
                    />
                    <span className="text-[#6EE7B7]">{activeOpt.comboPartnerChamp}</span>
                  </div>
                )}
                <p className="text-[10.5px] leading-snug text-[#CBD5E1]">{activeOpt.comboPlan}</p>
              </div>
            ) : (
              <p className="text-[10.5px] text-[#94A3B8]">
                {isTr
                  ? "Komp dengesini koruyan bağımsız güçlü koridor seçimi."
                  : "Standalone high-value lane anchor preserving draft balance."}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
