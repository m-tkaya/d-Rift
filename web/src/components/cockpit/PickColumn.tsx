"use client";

import React, { memo } from "react";
import { ArrowLeftRight, Lock, X } from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { OrderBadge, RoleIcon, SideBadge, TeamCrest } from "../TacticalPrimitives";
import { assignPickSlotRoles, type ResolvedPickRole } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

interface PickColumnProps {
  side: "our" | "opp";
  team: TeamDossier;
  lineup?: Record<Role, PlayerProfile>;
  mapSide: MapSide;
  isFirstPick: boolean;
  pickSlots: Array<{ s: DraftTurnSlot; i: number }>;
  banSlots: Array<{ s: DraftTurnSlot; i: number }>;
  actions: string[];
  activeIdx: number;
  isDraftComplete: boolean;
  onSelectSlot: (idx: number) => void;
  onClearSlot?: (idx: number) => void;
  onCycleFlexRole?: (champion: string) => void;
  resolvedPicks: ResolvedPickRole[];
  compFooter?: React.ReactNode;
  model: DraftModelBundle;
  locale: Locale;
}

export const PickColumn = memo(function PickColumn({
  side,
  team,
  lineup,
  mapSide,
  isFirstPick,
  pickSlots,
  banSlots,
  actions,
  activeIdx,
  isDraftComplete,
  onSelectSlot,
  onClearSlot,
  onCycleFlexRole,
  resolvedPicks,
  compFooter,
  model,
  locale,
}: PickColumnProps) {
  const isTr = locale === "tr";
  const isOpp = side === "opp";
  const isBlue = mapSide === "blue";
  const sideText = isBlue ? "text-[#1D4ED8]" : "text-[#DC2626]";
  const lockedCount = pickSlots.filter(({ i }) => Boolean(actions[i])).length;
  const slotRoles = assignPickSlotRoles(pickSlots, actions, resolvedPicks);
  const activeLineup = lineup ?? team.active_lineup;
  const lockedRoleSet = new Set<Role>(
    pickSlots
      .map(({ i }, idx) => (actions[i] ? slotRoles[idx] : null))
      .filter((r): r is Role => Boolean(r))
  );
  const openRolesSummary = (["top", "jungle", "mid", "bot", "support"] as Role[])
    .filter((r) => !lockedRoleSet.has(r))
    .map((r) => roleLabel(r, locale))
    .join(" · ");

  const renderBanTile = (s: DraftTurnSlot, i: number) => {
    const ch = actions[i];
    const isAct = i === activeIdx && !isDraftComplete;
    return (
      <div
        key={s.seq}
        role="button"
        tabIndex={0}
        onClick={() => onSelectSlot(i)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectSlot(i);
          }
        }}
        title={ch ? `${s.label}: ${ch}` : s.label}
        className={`tactical-btn group relative flex flex-col items-center gap-1 rounded-xl border p-1.5 cursor-pointer ${
          isAct
            ? "active-slot-ruby border-[#DC2626] bg-[#FEF2F2]"
            : ch
              ? "border-[#E2E5EC] bg-white hover:border-[#CBD5E1]"
              : "border-[#E2E5EC] bg-[#F8F9FB] hover:border-[#CBD5E1] hover:bg-white"
        }`}
      >
        {ch && onClearSlot && (
          <button
            type="button"
            aria-label={isTr ? `${s.label} (${ch}) temizle` : `Clear ${s.label} (${ch})`}
            title={isTr ? "Slotu temizle" : "Clear slot"}
            onClick={(e) => {
              e.stopPropagation();
              onClearSlot(i);
            }}
            className="absolute -top-1.5 -right-1.5 z-20 flex h-4 w-4 items-center justify-center rounded-full border border-white bg-[#DC2626] text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-[#B91C1C] transition-opacity cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        )}
        {ch ? (
          <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF0F4] font-mono text-[10px] font-semibold text-[#64748B]">
            {s.label.split(" ")[1]}
          </div>
        )}
        <span className="max-w-full truncate text-[9.5px] font-semibold text-[#475569] leading-tight">
          {ch || s.label.split(" ")[1]}
        </span>
      </div>
    );
  };

  return (
    <div className="lg:col-span-3 bento-card rounded-2xl overflow-hidden flex flex-col">
      {/* Bold 4px Royal Cobalt (Blue) or Broadcast Crimson (Red) Top Side Accent Bar */}
      <div className={`h-1 w-full ${isBlue ? "bg-[#1D4ED8]" : "bg-[#DC2626]"}`} />

      <div className="p-3.5 space-y-2.5 flex-1 flex flex-col">
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-2 pb-2 border-b border-[#EEF0F4] ${
            isOpp ? "flex-row-reverse" : ""
          }`}
        >
          <div className={`flex items-center gap-2 min-w-0 ${isOpp ? "flex-row-reverse" : ""}`}>
            <TeamCrest name={team.team_name} region={team.explorer.region} size="xs" />
            <span className="truncate font-broadcast text-[17px] font-extrabold uppercase tracking-tight text-[#0F172A]">
              {team.team_name}
            </span>
            <SideBadge side={mapSide} locale={locale} />
            <OrderBadge isFp={isFirstPick} />
          </div>
          <span className={`font-mono text-[12px] font-bold tabular-nums shrink-0 ${sideText}`}>
            {lockedCount}/5
          </span>
        </div>

        {/* 5 Crisp Sculpted White Pick Slots with Official-Style LoL Lane Icons */}
        <div className="space-y-2 flex-1">
          {pickSlots.map(({ s, i }, slotOrderIdx) => {
            const ch = actions[i];
            const isAct = i === activeIdx && !isDraftComplete;
            const resolved = ch ? resolvedPicks.find((r) => r.champion === ch) : undefined;
            const displayRole: Role = slotRoles[slotOrderIdx];
            const starterForRole = ch ? activeLineup?.[displayRole] : undefined;

            const canFlexSwap = Boolean(
              ch &&
                resolved &&
                onCycleFlexRole &&
                (resolved.viableRoles.length >= 2 || resolved.manualOverride)
            );

            return (
              <div
                key={`${s.seq}-${ch || "empty"}`}
                role="button"
                tabIndex={0}
                onClick={() => onSelectSlot(i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectSlot(i);
                  }
                }}
                className={`group relative h-[66px] w-full rounded-xl border px-3 transition-[border-color,background-color,box-shadow,transform] duration-150 cursor-pointer flex items-center ${
                  isOpp ? "text-right justify-end" : "text-left"
                } ${ch ? "slot-lock-flash " : ""}${
                  isAct
                    ? isBlue
                      ? "active-slot-blue border-[#1D4ED8] bg-[#EFF6FF]"
                      : "active-slot-ruby border-[#DC2626] bg-[#FEF2F2]"
                    : ch
                      ? "border-[#D8DCE6] bg-white hover:border-[#94A3B8] shadow-[0_1px_2px_rgba(14,16,20,0.04)]"
                      : "border-[#E6E9F0] bg-[#F8F9FB] hover:border-[#CBD5E1] hover:bg-white"
                }`}
              >
                {ch && onClearSlot && (
                  <button
                    type="button"
                    aria-label={isTr ? `${s.label} (${ch}) temizle` : `Clear ${s.label} (${ch})`}
                    title={isTr ? "Slotu temizle (Backspace)" : "Clear slot (Backspace)"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearSlot(i);
                    }}
                    className={`absolute top-1.5 ${
                      isOpp ? "left-1.5" : "right-1.5"
                    } z-20 flex h-5 w-5 items-center justify-center rounded-full border border-[#E2E5EC] bg-white text-[#64748B] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:border-[#DC2626] hover:bg-[#DC2626] hover:text-white transition-all cursor-pointer shadow-xs`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}

                <div
                  className={`flex items-center gap-2.5 min-w-0 w-full ${
                    isOpp ? "flex-row-reverse justify-start" : ""
                  }`}
                >
                  {/* Crisp Lane Glyph Indicator (locked picks only; open slots are role-agnostic in pro draft!) */}
                  <div className="flex flex-col items-center justify-center w-7 shrink-0">
                    {ch ? (
                      <>
                        <RoleIcon role={displayRole} className="h-4 w-4 text-[#0F172A]" />
                        <span className="mt-0.5 font-mono text-[8.5px] font-bold uppercase tracking-wider text-[#64748B]">
                          {roleLabel(displayRole, locale)}
                        </span>
                      </>
                    ) : (
                      <span
                        className={`font-mono text-[9px] font-bold uppercase tracking-wider ${
                          isAct ? sideText : "text-[#94A3B8]"
                        }`}
                      >
                        {isTr ? "AÇIK" : "OPEN"}
                      </span>
                    )}
                  </div>

                  {/* Champion Portrait or Clean Open Slot Box */}
                  {ch ? (
                    <ChampAvatar
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      size="md"
                      className="shadow-xs"
                    />
                  ) : (
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border font-mono text-[10.5px] font-bold ${
                        isAct
                          ? isBlue
                            ? "border-[#1D4ED8]/35 bg-white text-[#1D4ED8]"
                            : "border-[#DC2626]/35 bg-white text-[#DC2626]"
                          : "border-[#E2E5EC] bg-white text-[#94A3B8]"
                      }`}
                    >
                      {s.label.split(" ")[1]}
                    </div>
                  )}

                  {/* Champion Name + Starter / Turn Context */}
                  <div className="min-w-0 flex-1">
                    <div
                      className={`flex items-center gap-1.5 font-mono text-[9.5px] font-bold uppercase tracking-wide ${
                        isAct ? sideText : "text-[#64748B]"
                      } ${isOpp ? "justify-end" : ""}`}
                    >
                      {!isOpp && isAct && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                            isBlue ? "bg-[#1D4ED8]" : "bg-[#DC2626]"
                          }`}
                        />
                      )}
                      {isOpp && resolved && canFlexSwap && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCycleFlexRole?.(ch);
                          }}
                          title={`${t(locale, "flex_swap_hint")} (${resolved.viableRoles.map((r) => roleLabel(r, locale)).join(" / ")})`}
                          className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.2 text-[9px] font-bold cursor-pointer transition-colors ${
                            resolved.manualOverride
                              ? "border-[#6D28D9]/45 bg-[#F5F3FF] text-[#6D28D9]"
                              : "border-[#CBD5E1] bg-[#F8F9FB] text-[#334155] hover:border-[#6D28D9] hover:text-[#6D28D9]"
                          }`}
                        >
                          {resolved.manualOverride ? (
                            <Lock className="h-2.5 w-2.5" />
                          ) : (
                            <ArrowLeftRight className="h-2.5 w-2.5" />
                          )}
                          <span>{roleLabel(resolved.primaryRole, locale)}</span>
                        </button>
                      )}
                      <span>
                        {isAct
                          ? isTr
                            ? "AKTİF SEÇİM"
                            : "ACTIVE PICK"
                          : s.label}
                      </span>
                      {!isOpp && resolved && canFlexSwap && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCycleFlexRole?.(ch);
                          }}
                          title={`${t(locale, "flex_swap_hint")} (${resolved.viableRoles.map((r) => roleLabel(r, locale)).join(" / ")})`}
                          className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.2 text-[9px] font-bold cursor-pointer transition-colors ${
                            resolved.manualOverride
                              ? "border-[#6D28D9]/45 bg-[#F5F3FF] text-[#6D28D9]"
                              : "border-[#CBD5E1] bg-[#F8F9FB] text-[#334155] hover:border-[#6D28D9] hover:text-[#6D28D9]"
                          }`}
                        >
                          <span>{roleLabel(resolved.primaryRole, locale)}</span>
                          {resolved.manualOverride ? (
                            <Lock className="h-2.5 w-2.5" />
                          ) : (
                            <ArrowLeftRight className="h-2.5 w-2.5" />
                          )}
                        </button>
                      )}
                      {isOpp && isAct && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                            isBlue ? "bg-[#1D4ED8]" : "bg-[#DC2626]"
                          }`}
                        />
                      )}
                    </div>

                    <div className="truncate font-broadcast text-[17px] font-extrabold tracking-tight text-[#0F172A] leading-tight">
                      {ch ||
                        (isAct
                          ? isTr
                            ? "Sıradaki Seçim"
                            : "Any Open Role"
                          : isTr
                            ? "Açık Seçim Slotu"
                            : "Open Pick Slot")}
                    </div>
                    {ch && starterForRole ? (
                      <div className="truncate text-[11px] font-medium text-[#64748B] leading-tight">
                        {starterForRole.player_name}
                      </div>
                    ) : !ch && isAct && openRolesSummary ? (
                      <div className="truncate font-mono text-[10px] font-medium text-[#64748B] leading-tight">
                        {openRolesSummary}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Grouped [B1-B3] | [B4-B5] Bans */}
        <div className="pt-2 border-t border-[#EEF0F4] space-y-1.5">
          <div className={`text-[10px] font-bold uppercase tracking-wider text-[#64748B] ${isOpp ? "text-right" : ""}`}>
            {isTr ? "BANLAR" : "BANS"}
          </div>
          <div className="flex items-center gap-1.5">
            {isOpp ? (
              <>
                <div className="grid w-[39%] grid-cols-2 gap-1.5">
                  {banSlots.slice(3, 5).map(({ s, i }) => renderBanTile(s, i))}
                </div>
                <div className="h-9 w-[1px] bg-[#E2E5EC]" />
                <div className="grid flex-1 grid-cols-3 gap-1.5">
                  {banSlots.slice(0, 3).map(({ s, i }) => renderBanTile(s, i))}
                </div>
              </>
            ) : (
              <>
                <div className="grid flex-1 grid-cols-3 gap-1.5">
                  {banSlots.slice(0, 3).map(({ s, i }) => renderBanTile(s, i))}
                </div>
                <div className="h-9 w-[1px] bg-[#E2E5EC]" />
                <div className="grid w-[39%] grid-cols-2 gap-1.5">
                  {banSlots.slice(3, 5).map(({ s, i }) => renderBanTile(s, i))}
                </div>
              </>
            )}
          </div>
        </div>

        {compFooter}
      </div>
    </div>
  );
});
