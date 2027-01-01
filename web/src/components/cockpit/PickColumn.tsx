"use client";

import React, { memo, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Ban, ChevronDown, Film, Flame, Swords, X } from "lucide-react";
import { ChampAvatar, ChampSplashBackdrop } from "../ChampAvatar";
import { OrderBadge, RoleIcon, SideBadge, TeamCrest } from "../TacticalPrimitives";
import { Pp } from "../Term";
import {
  assignPickSlotRoles,
  PRO_KNOWN_FLEX_ROLES,
  ROLES,
  type ResolvedPickRole,
} from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import {
  comfortCountLabel,
  hasPlayerData,
  poolRecordLabel,
  MIN_GAMES_FOR_WR_PCT,
  poolTierLabel,
} from "@/lib/player-data";
import { type LaneMatchupRead } from "@/lib/pro-coach";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  FilmRoomQuery,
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
  oppTeam?: TeamDossier;
  oppLineup?: Record<Role, PlayerProfile>;
  laneMatchups?: LaneMatchupRead[];
  onOpenFilmRoom?: (q: FilmRoomQuery) => void;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  burnedSet?: Set<string>;
  bannedSet?: Set<string>;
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
  onSetFlexRole?: (champion: string, role: Role | null) => void;
  resolvedPicks: ResolvedPickRole[];
  openRoleProbs?: Record<Role, number>;
  slotOrderMode?: "pick" | "lane";
  onToggleSlotOrderMode?: () => void;
  compFooter?: React.ReactNode;
  model: DraftModelBundle;
  locale: Locale;
}

export const PickColumn = memo(function PickColumn({
  side,
  team,
  lineup,
  oppTeam,
  oppLineup,
  laneMatchups,
  onOpenFilmRoom,
  onOpenPlayerPool,
  burnedSet,
  bannedSet,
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
  onSetFlexRole,
  resolvedPicks,
  openRoleProbs,
  slotOrderMode = "lane",
  onToggleSlotOrderMode,
  compFooter,
  model,
  locale,
}: PickColumnProps) {
  const [openFlexChamp, setOpenFlexChamp] = useState<string | null>(null);
  const [openIntelChamp, setOpenIntelChamp] = useState<string | null>(null);
  const columnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openFlexChamp && !openIntelChamp) return;
    const onDocDown = (e: MouseEvent) => {
      if (columnRef.current && !columnRef.current.contains(e.target as Node)) {
        setOpenFlexChamp(null);
        setOpenIntelChamp(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenFlexChamp(null);
        setOpenIntelChamp(null);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openFlexChamp, openIntelChamp]);

  useEffect(() => {
    if (openFlexChamp && !pickSlots.some(({ i }) => actions[i] === openFlexChamp)) {
      setOpenFlexChamp(null);
    }
    if (openIntelChamp && !pickSlots.some(({ i }) => actions[i] === openIntelChamp)) {
      setOpenIntelChamp(null);
    }
  }, [openFlexChamp, openIntelChamp, pickSlots, actions]);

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
  const isLaneMode = slotOrderMode === "lane";
  const nextEmptyIdx = (() => {
    const idx = actions.findIndex((a) => !a);
    return idx === -1 ? 20 : idx;
  })();
  const canSelectSlotIdx = (idx: number) =>
    Boolean(actions[idx]) || idx === nextEmptyIdx;
  const activePickEntry = !isDraftComplete
    ? pickSlots.find(({ i }) => i === activeIdx)
    : undefined;
  const openRolesSummary = (["top", "jungle", "mid", "bot", "support"] as Role[])
    .filter((r) => !lockedRoleSet.has(r))
    .map((r) => roleLabel(r, locale))
    .join(" · ");

  const renderBanTile = (s: DraftTurnSlot, i: number) => {
    const ch = actions[i];
    const isAct = i === activeIdx && !isDraftComplete;
    const isSelectable = canSelectSlotIdx(i);
    return (
      <div
        key={s.seq}
        role="button"
        tabIndex={isSelectable ? 0 : -1}
        aria-disabled={!isSelectable}
        aria-label={ch ? `${s.label}: ${ch}` : `Select ${s.label}`}
        aria-current={isAct ? "step" : undefined}
        onClick={() => {
          if (isSelectable) onSelectSlot(i);
        }}
        onKeyDown={(e) => {
          if (!isSelectable) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectSlot(i);
          }
        }}
        title={
          ch
            ? `${s.label}: ${ch} (click to edit)`
            : isAct
              ? `${s.label} — active ban turn`
              : `${s.label} (unlocks sequentially)`
        }
        className={`tactical-btn group relative flex flex-col items-center gap-1 rounded-xl border p-1.5 ${
          isSelectable ? "cursor-pointer" : "cursor-default"
        } ${
          isAct
            ? "active-slot-ruby border-[#DC2626] bg-[#FEF2F2]"
            : ch
              ? "border-[#E2E5EC] bg-white hover:border-[#CBD5E1]"
              : "border-[#E2E5EC] bg-[#F8F9FB]"
        }`}
      >
        {ch && onClearSlot && (
          <button
            type="button"
            data-compact-touch="true"
            aria-label={`Clear ${s.label} (${ch})`}
            title="Clear slot"
            onClick={(e) => {
              e.stopPropagation();
              onClearSlot(i);
            }}
            className="absolute -top-1.5 -right-1.5 z-20 flex h-4 w-4 items-center justify-center rounded-full border border-white bg-[#DC2626] text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#B91C1C] transition-opacity cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        )}
        {ch ? (
          <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-[#CBD5E1] bg-[#EEF0F4] text-[#94A3B8]">
            <Ban className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
          </div>
        )}
        <span
          title={ch || s.label}
          className={`max-w-full truncate px-0.5 leading-tight tracking-tight ${
            ch
              ? "text-[12px] font-semibold text-[#475569]"
              : "font-mono text-[12px] font-bold text-[#475569]"
          }`}
        >
          {ch || s.label.split(" ")[1]}
        </span>
      </div>
    );
  };

  return (
    <div ref={columnRef} className="bento-card rounded-2xl flex flex-col relative">
      <div className={`h-1.5 w-full rounded-t-2xl ${isBlue ? "broadcast-beam-blue" : "broadcast-beam-red"}`} />

      <div className="p-3.5 space-y-2.5 flex-1 flex flex-col">
        {/* Header (2 tidy micro-rows so team names like CLOUD9 KIA never truncate at 1440px) */}
        <div className="space-y-1.5 pb-2 border-b border-[#EEF0F4]">
          <div
            className={`flex items-center justify-between gap-1.5 ${
              isOpp ? "flex-row-reverse" : ""
            }`}
          >
            <div className={`flex items-center gap-1.5 min-w-0 ${isOpp ? "flex-row-reverse" : ""}`}>
              <TeamCrest name={team.team_name} region={team.explorer.region} size="xs" />
              <span className="truncate font-broadcast text-[15.5px] font-extrabold uppercase tracking-tight text-[#0F172A]">
                {team.team_name}
              </span>
            </div>
            <span className={`font-mono text-[12px] font-bold tabular-nums shrink-0 ${sideText}`}>
              {lockedCount}/5
            </span>
          </div>
          <div
            className={`flex items-center justify-between gap-1.5 ${
              isOpp ? "flex-row-reverse" : ""
            }`}
          >
            <div className={`flex items-center gap-1 flex-wrap ${isOpp ? "flex-row-reverse" : ""}`}>
              <SideBadge side={mapSide} locale={locale} />
              <OrderBadge isFp={isFirstPick} />
              {activePickEntry && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wide ${
                    isBlue
                      ? "border-[#38BDF8]/45 bg-[#EFF6FF] text-[#1D4ED8]"
                      : "border-[#FB7185]/45 bg-[#FEF2F2] text-[#DC2626]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                      isBlue ? "bg-[#38BDF8]" : "bg-[#FB7185]"
                    }`}
                  />
                  {activePickEntry.s.label}
                </span>
              )}
            </div>
            {onToggleSlotOrderMode && (
              <button
                type="button"
                onClick={onToggleSlotOrderMode}
                title={
                  slotOrderMode === "lane"
                    ? "Esports Broadcast Order (TOP→SUP with starter names & live Flex reads) — click for chronological P1→P5 order"
                    : "Chronological Pick Order (P1→P5) — click for Esports Broadcast Order (TOP→SUP)"
                }
                className="tactical-btn rounded-md border border-[#CBD5E1] bg-[#F8F9FB] px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[#475569] hover:border-[#1D4ED8]/50 hover:text-[#1D4ED8] cursor-pointer shrink-0"
              >
                {slotOrderMode === "lane" ? "TOP–SUP" : "P1–P5"}
              </button>
            )}
          </div>
        </div>

        {/* 5 Crisp Sculpted Pick Slots — Esports TOP→SUP Roster Order (default) or Chronological P1→P5 */}
        <div className="space-y-2 flex-1">
          {(isLaneMode
            ? pickSlots
                .map((entry, slotOrderIdx) => ({ entry, slotOrderIdx }))
                .sort((a, b) => ROLES.indexOf(slotRoles[a.slotOrderIdx]) - ROLES.indexOf(slotRoles[b.slotOrderIdx]))
            : pickSlots.map((entry, slotOrderIdx) => ({ entry, slotOrderIdx }))
          ).map(({ entry: { s, i }, slotOrderIdx }) => {
            const ch = actions[i];
            // In Esports TOP-SUP Lane Mode, an open pick turn (e.g. SP P1) can pick ANY open role —
            // never falsely highlight TOP (Dhokla) as the active picker! Only highlight filled slots being edited or chronological P1-P5 slots.
            const isAct =
              i === activeIdx && !isDraftComplete && (Boolean(ch) || !isLaneMode);
            const targetPickIdx = !ch && isLaneMode && activePickEntry ? activePickEntry.i : i;
            const isPickSelectable = canSelectSlotIdx(targetPickIdx);
            const resolved = ch ? resolvedPicks.find((r) => r.champion === ch) : undefined;
            const displayRole: Role = slotRoles[slotOrderIdx];
            const starterForRole = activeLineup?.[displayRole];
            const poolHit = ch && starterForRole
              ? starterForRole.pool.find((p) => p.champion === ch)
              : undefined;
            const oppStarterForRole = ch ? oppLineup?.[displayRole] : undefined;
            const laneRead = ch ? laneMatchups?.find((m) => m.role === displayRole) : undefined;
            const opposingChamp = laneRead ? (isOpp ? laneRead.ourChamp : laneRead.oppChamp) : null;

            // Live Flex Detection:
            // 1) If this slot is LOCKED and the champion is still a live multi-lane flex with another open viable role
            //    (either posterior ambiguity < 88% like Aurora/Varus/Ambessa, OR a canonical pro flex staple like Yone MID/TOP)
            const openAltFlexRoles =
              ch && resolved && !resolved.manualOverride && resolved.viableRoles.length >= 2
                ? resolved.viableRoles.filter((vr) => vr !== displayRole && !lockedRoleSet.has(vr))
                : [];
            const isLiveAmbiguousFlex =
              openAltFlexRoles.length > 0 &&
              ((resolved?.confidence ?? 1) < 0.88 || Boolean(PRO_KNOWN_FLEX_ROLES[ch]));
            // 2) If this lane is OPEN, find the strongest already-locked flex champion on this team that could flex here
            //    (also includes manually swapped flexes so every 1-click Flex Swap has an instant 1-click reverse!)
            const flexSourceForOpenLane =
              !ch && isLaneMode
                ? resolvedPicks
                    .filter(
                      (rp) =>
                        rp.viableRoles.length >= 2 &&
                        rp.primaryRole !== displayRole &&
                        rp.viableRoles.includes(displayRole) &&
                        (rp.manualOverride ||
                          rp.confidence < 0.88 ||
                          Boolean(PRO_KNOWN_FLEX_ROLES[rp.champion]))
                    )
                    .sort(
                      (a, b) =>
                        Number(Boolean(b.manualOverride)) - Number(Boolean(a.manualOverride)) ||
                        (b.roleDistribution[displayRole] ?? 0) -
                          (a.roleDistribution[displayRole] ?? 0)
                    )[0]
                : undefined;
            // Use the true team-conditioned posterior from resolveTeamRolesAndFlex (never raw global share!)
            const flexAltPct = flexSourceForOpenLane
              ? Math.round((flexSourceForOpenLane.roleDistribution[displayRole] ?? 0) * 100)
              : null;
            const openLanePct = Math.round((openRoleProbs?.[displayRole] ?? 1) * 100);

            const hasFreeRolePicker = Boolean(ch && onSetFlexRole);
            const canLegacyFlexSwap = Boolean(
              ch &&
                resolved &&
                onCycleFlexRole &&
                (resolved.viableRoles.length >= 2 || resolved.manualOverride)
            );
            const showFlexButton = hasFreeRolePicker || canLegacyFlexSwap;
            const isFlexMenuOpen = Boolean(hasFreeRolePicker && ch && openFlexChamp === ch);
            const isIntelOpen = Boolean(ch && openIntelChamp === ch);

            const handleRoleBadgeClick = (e: React.MouseEvent) => {
              e.stopPropagation();
              if (!ch) return;
              setOpenIntelChamp(null);
              if (onSetFlexRole) {
                setOpenFlexChamp((prev) => (prev === ch ? null : ch));
              } else if (canLegacyFlexSwap) {
                onCycleFlexRole?.(ch);
              }
            };

            const handleIntelToggle = (e: React.MouseEvent) => {
              e.stopPropagation();
              if (!ch) return;
              setOpenFlexChamp(null);
              setOpenIntelChamp((prev) => (prev === ch ? null : ch));
            };

            const flexButtonTitle = hasFreeRolePicker
              ? `Lane Swap — assign ${ch} to any lane (swaps automatically with current lane champion)${
                  resolved && resolved.viableRoles.length >= 2
                    ? ` · flex: ${resolved.viableRoles.map((r) => roleLabel(r, locale)).join(" / ")} (${Math.round(resolved.confidence * 100)}% ${roleLabel(displayRole, locale)})`
                    : ""
                }`
              : `${t(locale, "flex_swap_hint")} (${(resolved?.viableRoles ?? [displayRole])
                  .map((r) => roleLabel(r, locale))
                  .join(" / ")})`;

            const renderFlexPill = () => (
              <button
                type="button"
                aria-haspopup={hasFreeRolePicker ? "menu" : undefined}
                aria-expanded={hasFreeRolePicker ? isFlexMenuOpen : undefined}
                onClick={handleRoleBadgeClick}
                title={flexButtonTitle}
                className={`pointer-events-auto inline-flex items-center gap-0.5 rounded-md border px-1.5 py-px text-[12px] font-bold cursor-pointer transition-colors ${
                  resolved?.manualOverride || isFlexMenuOpen || isLiveAmbiguousFlex
                    ? "border-[#A78BFA]/70 bg-[#7C3AED]/30 text-[#EDE9FE]"
                    : "border-white/20 bg-black/45 text-[#E2E8F0] hover:border-[#38BDF8]/70 hover:text-white"
                }`}
              >
                <ArrowLeftRight className="h-2.5 w-2.5 opacity-85" />
                <span>
                  {isLiveAmbiguousFlex
                    ? `FLEX ${roleLabel(displayRole, locale)}/${roleLabel(openAltFlexRoles[0], locale)}`
                    : roleLabel(displayRole, locale)}
                </span>
                <ChevronDown className="h-2.5 w-2.5 opacity-75" />
              </button>
            );

            return (
              <div
                key={`${s.seq}-${ch || "empty"}`}
                className={`group relative h-[68px] w-full rounded-xl border px-3 transition-[border-color,background-color,box-shadow,transform] duration-150 ${
                  isPickSelectable ? "cursor-pointer" : "cursor-default"
                } flex items-center ${
                  isFlexMenuOpen || isIntelOpen ? "z-40" : ""
                } ${isOpp ? "text-right justify-end" : "text-left"} ${
                  ch ? "slot-lock-flash " : ""
                }${
                  isAct
                    ? isBlue
                      ? "active-slot-blue border-[#38BDF8] bg-[#EFF6FF]"
                      : "active-slot-ruby border-[#FB7185] bg-[#FEF2F2]"
                    : ch
                      ? `broadcast-pick-frame ${
                          isBlue ? "broadcast-pick-frame-blue" : "broadcast-pick-frame-red"
                        }`
                      : flexSourceForOpenLane
                        ? "border-[#A78BFA]/45 bg-[#F8F9FB] hover:border-[#7C3AED]/60"
                        : "border-[#E6E9F0] bg-[#F8F9FB] hover:border-[#CBD5E1] hover:bg-[var(--bg-surface)]"
                }`}
              >
                {/* Sibling hit-target button ONLY when slot is selectable — avoids nested interactive ARIA (WCAG 4.1.2) so player buttons stay 100% enabled during Ban turns */}
                {isPickSelectable && (
                  <button
                    type="button"
                    aria-label={
                      ch
                        ? `${s.label}: ${ch} (${roleLabel(displayRole, locale)})`
                        : isLaneMode && starterForRole
                          ? `Select ${roleLabel(displayRole, locale)} (${starterForRole.player_name})`
                          : `Select ${s.label}`
                    }
                    aria-current={isAct ? "step" : undefined}
                    onClick={() => onSelectSlot(targetPickIdx)}
                    className="absolute inset-0 z-0 rounded-[inherit] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]"
                  />
                )}
                {/* LCS / Worlds Horizontal Splash-Art Layer (strictly clipped inside slot so popovers stay unclipped!) */}
                {ch && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
                  >
                    <ChampSplashBackdrop
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      variant="slot"
                      align={isOpp ? "right" : "left"}
                      tone={isBlue ? "blue" : "ruby"}
                      hoverZoom
                    />
                    <div
                      className={`absolute inset-0 ${isBlue ? "broadcast-pick-wash-blue" : "broadcast-pick-wash-red"}`}
                    />
                  </div>
                )}

                {ch && onClearSlot && (
                  <button
                    type="button"
                    data-compact-touch="true"
                    aria-label={`Clear ${s.label} (${ch})`}
                    title="Clear slot (Backspace)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearSlot(i);
                    }}
                    className={`absolute top-1.5 ${
                      isOpp ? "left-1.5" : "right-1.5"
                    } z-20 flex h-5 w-5 items-center justify-center rounded-full border border-white/25 bg-black/70 text-[#E2E8F0] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:border-[#EF4444] hover:bg-[#DC2626] hover:text-white transition-all cursor-pointer shadow-xs`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}

                <div
                  style={ch ? { background: "none" } : undefined}
                  className={`pointer-events-none relative z-10 flex items-center gap-2.5 min-w-0 w-full ${
                    ch ? "obsidian-stage !bg-transparent !bg-none !border-0 !shadow-none !p-0" : ""
                  } ${isOpp ? "flex-row-reverse justify-start" : ""}`}
                >
                  {/* Crisp Lane Glyph Indicator (locked picks click to assign ANY of 5 roles!) */}
                  <div className="flex flex-col items-center justify-center w-7 shrink-0">
                    {ch ? (
                      showFlexButton ? (
                        <button
                          type="button"
                          onClick={handleRoleBadgeClick}
                          title={flexButtonTitle}
                          aria-label={`Change role for ${ch} (${roleLabel(displayRole, locale)})`}
                          className={`pointer-events-auto flex flex-col items-center justify-center rounded-lg px-1 py-0.5 transition-colors cursor-pointer ${
                            resolved?.manualOverride || isFlexMenuOpen
                              ? "bg-[#7C3AED]/30 text-[#DDD6FE]"
                              : "hover:bg-white/[0.12]"
                          }`}
                        >
                          <RoleIcon
                            role={displayRole}
                            className={`h-4 w-4 ${
                              resolved?.manualOverride ? "text-[#DDD6FE]" : "text-white"
                            }`}
                          />
                          <span
                            className={`mt-0.5 font-mono text-[12px] font-bold uppercase tracking-wider ${
                              resolved?.manualOverride ? "text-[#DDD6FE]" : "text-[#CBD5E1]"
                            }`}
                          >
                            {roleLabel(displayRole, locale)}
                          </span>
                        </button>
                      ) : (
                        <>
                          <RoleIcon role={displayRole} className="h-4 w-4 text-white" />
                          <span className="mt-0.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#CBD5E1]">
                            {roleLabel(displayRole, locale)}
                          </span>
                        </>
                      )
                    ) : isLaneMode ? (
                      <>
                        <RoleIcon
                          role={displayRole}
                          className={`h-4 w-4 ${
                            isAct
                              ? sideText
                              : flexSourceForOpenLane
                                ? "text-[#A78BFA]"
                                : "text-[#64748B]"
                          }`}
                        />
                        <span
                          className={`mt-0.5 font-mono text-[12px] font-bold uppercase tracking-wider ${
                            isAct
                              ? sideText
                              : flexSourceForOpenLane
                                ? "text-[#A78BFA]"
                                : "text-[#94A3B8]"
                          }`}
                        >
                          {roleLabel(displayRole, locale)}
                        </span>
                      </>
                    ) : (
                      <span
                        className={`font-mono text-[12px] font-bold uppercase tracking-wider ${
                          isAct ? sideText : "text-[#94A3B8]"
                        }`}
                      >
                        OPEN
                      </span>
                    )}
                  </div>

                  {/* Champion Portrait or Clean Open Lane/Turn Box */}
                  {ch ? (
                    <ChampAvatar
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      size="md"
                      className="shadow-[0_6px_16px_rgba(0,0,0,0.55)] ring-1 ring-white/25"
                    />
                  ) : (
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border font-mono text-[12px] font-bold ${
                        isAct
                          ? isBlue
                            ? "border-[#1D4ED8]/45 bg-white text-[#1D4ED8] shadow-xs"
                            : "border-[#DC2626]/45 bg-white text-[#DC2626] shadow-xs"
                          : flexSourceForOpenLane
                            ? "border-[#A78BFA]/45 bg-[#7C3AED]/10 text-[#7C3AED]"
                            : "border-[#E2E5EC] bg-white text-[#94A3B8]"
                      }`}
                    >
                      {isAct ? (
                        s.label.split(" ")[1]
                      ) : isLaneMode ? (
                        <RoleIcon role={displayRole} className="h-4 w-4 opacity-75" />
                      ) : (
                        s.label.split(" ")[1]
                      )}
                    </div>
                  )}

                  {/* Champion Name or Esports Starter Name + Live Flex / Turn Context */}
                  <div className="min-w-0 flex-1">
                    <div
                      className={`flex items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-wide ${
                        ch
                          ? isBlue
                            ? "text-[#93C5FD]"
                            : "text-[#FDA4AF]"
                          : isAct
                            ? sideText
                            : flexSourceForOpenLane
                              ? "text-[#A78BFA]"
                              : "text-[#64748B]"
                      } ${isOpp ? "justify-end" : ""}`}
                    >
                      {!isOpp && isAct && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                            isBlue ? "bg-[#38BDF8]" : "bg-[#FB7185]"
                          }`}
                        />
                      )}
                      {isOpp && showFlexButton && renderFlexPill()}
                      <span>
                        {ch
                          ? s.label
                          : isAct
                            ? `ACTIVE · ${s.label}`
                            : isLaneMode
                              ? flexSourceForOpenLane
                                ? openLanePct < 95
                                  ? `OPEN · ${openLanePct}% OPEN`
                                  : `OPEN · ${roleLabel(displayRole, locale)} · FLEX`
                                : `OPEN · ${roleLabel(displayRole, locale)}`
                              : s.label}
                      </span>
                      {!isOpp && showFlexButton && renderFlexPill()}
                      {isOpp && isAct && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                            isBlue ? "bg-[#38BDF8]" : "bg-[#FB7185]"
                          }`}
                        />
                      )}
                    </div>

                    <div
                      className={`truncate font-broadcast text-[17px] sm:text-[18px] font-extrabold tracking-tight leading-tight ${
                        ch ? "text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]" : "text-[#0F172A]"
                      }`}
                    >
                      {ch ? (
                        ch
                      ) : isLaneMode && starterForRole ? (
                        onOpenPlayerPool ? (
                          <button
                            type="button"
                            data-testid={`roster-player-btn-${side}-${displayRole}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenPlayerPool(side, displayRole);
                            }}
                            title={`Open ${starterForRole.player_name} Player Pool & Overrides drawer`}
                            className="pointer-events-auto hover:text-[#0284C7] hover:underline transition-colors cursor-pointer truncate max-w-full"
                          >
                            {starterForRole.player_name}
                          </button>
                        ) : (
                          starterForRole.player_name
                        )
                      ) : isAct ? (
                        "Any Open Role"
                      ) : (
                        "Open Pick Slot"
                      )}
                    </div>
                    {ch && starterForRole ? (
                      <div
                        className={`flex items-center gap-1 text-[12px] font-medium text-[#CBD5E1] leading-tight min-w-0 ${
                          isOpp ? "justify-end" : ""
                        }`}
                      >
                        {onOpenPlayerPool ? (
                          <button
                            type="button"
                            data-testid={`roster-player-btn-${side}-${displayRole}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenPlayerPool(side, displayRole);
                            }}
                            title={`Open ${starterForRole.player_name} Player Pool & Overrides drawer`}
                            className="pointer-events-auto truncate hover:text-[#7DD3FC] hover:underline cursor-pointer"
                          >
                            {starterForRole.player_name}
                          </button>
                        ) : (
                          <span className="truncate">{starterForRole.player_name}</span>
                        )}
                        <button
                          type="button"
                          data-testid={`pick-intel-btn-${side}-${slotOrderIdx}`}
                          aria-expanded={isIntelOpen}
                          aria-label={`Inspect ${starterForRole.player_name} on ${ch} stats & matchup`}
                          title="Open GRID player & matchup intel"
                          onClick={handleIntelToggle}
                          className={`pointer-events-auto inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-px font-mono text-[12px] font-semibold tabular-nums transition-colors cursor-pointer ${
                            isIntelOpen
                              ? "bg-[#38BDF8]/25 text-[#BAE6FD] border border-[#38BDF8]/55"
                              : poolHit && poolHit.games > 0
                                ? poolHit.raw_wr >= 0.55
                                  ? "bg-[#059669]/25 text-[#6EE7B7] hover:bg-[#059669]/40"
                                  : poolHit.raw_wr < 0.45 && poolHit.games >= 3
                                    ? "bg-amber-500/25 text-amber-200 hover:bg-amber-500/40"
                                    : "bg-white/10 text-[#E2E8F0] hover:bg-white/20"
                                : "bg-white/8 text-[#94A3B8] hover:bg-white/16 hover:text-white"
                          }`}
                        >
                          <span>
                            {poolHit && poolHit.games > 0
                              ? `${poolHit.wins}W–${poolHit.games - poolHit.wins}L`
                              : poolHit?.coachReady
                                ? "Coach pick"
                                : "0 games"}
                          </span>
                          <ChevronDown
                            className={`h-2.5 w-2.5 transition-transform ${
                              isIntelOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                      </div>
                    ) : !ch && isLaneMode && flexSourceForOpenLane && onSetFlexRole ? (
                      <div className={`flex items-center gap-1 ${isOpp ? "justify-end" : ""}`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (flexSourceForOpenLane.manualOverride) {
                              // Check if displayRole is the champion's natural auto lane; reset to Auto cleanly
                              onSetFlexRole(flexSourceForOpenLane.champion, displayRole);
                            } else {
                              onSetFlexRole(flexSourceForOpenLane.champion, displayRole);
                            }
                          }}
                          title={`Move ${flexSourceForOpenLane.champion} into ${roleLabel(displayRole, locale)} (${starterForRole?.player_name ?? displayRole})`}
                          className="pointer-events-auto inline-flex items-center gap-1 rounded bg-[#7C3AED]/18 border border-[#A78BFA]/45 px-1.5 py-px font-mono text-[12px] font-bold text-[#6D28D9] hover:bg-[#7C3AED]/30 hover:text-white transition-colors cursor-pointer truncate max-w-full"
                        >
                          <ArrowLeftRight className="h-2.5 w-2.5 shrink-0" />
                          <span className="truncate">
                            {flexSourceForOpenLane.manualOverride
                              ? `Return ${flexSourceForOpenLane.champion} → ${roleLabel(displayRole, locale)}`
                              : `or ${flexSourceForOpenLane.champion} Flex${
                                  flexAltPct !== null && flexAltPct >= 10
                                    ? ` (${flexAltPct}%)`
                                    : " · Swap"
                                }`}
                          </span>
                        </button>
                      </div>
                    ) : !ch && isLaneMode && starterForRole ? (
                      <div
                        className={`flex items-center gap-1.5 mt-0.5 ${isOpp ? "justify-end" : ""}`}
                      >
                        <div className={`flex items-center gap-0.5 shrink-0 ${!isPickSelectable ? "pointer-events-auto" : ""}`}>
                          {starterForRole.pool.slice(0, 4).map((pe) => {
                            const isBurned = burnedSet?.has(pe.champion) ?? false;
                            const isBanned = bannedSet?.has(pe.champion) ?? false;
                            return (
                              <span
                                key={`mini-${displayRole}-${pe.champion}`}
                                title={`${pe.champion}: ${poolRecordLabel(pe)}${isBurned ? " · Fearless Burned" : isBanned ? " · Banned" : ""}`}
                                className={isBurned || isBanned ? "opacity-40 grayscale" : ""}
                              >
                                <ChampAvatar
                                  name={pe.champion}
                                  ddKey={model.champions[pe.champion]?.dd_key}
                                  size="xs"
                                  banned={isBurned || isBanned}
                                  className="!h-4 !w-4"
                                />
                              </span>
                            );
                          })}
                        </div>
                        <span className="truncate font-mono text-[12px] font-medium text-[#64748B] leading-tight">
                          {hasPlayerData(starterForRole) ? comfortCountLabel(starterForRole) : "no data"}
                        </span>
                      </div>
                    ) : !ch && isAct && openRolesSummary ? (
                      <div className="truncate font-mono text-[12px] font-medium text-[#64748B] leading-tight">
                        {openRolesSummary}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Free 5-Role Manual Lane Swap Popover */}
                {isFlexMenuOpen && ch && onSetFlexRole && (
                  <div
                    role="menu"
                    aria-label={`Lane swap for ${ch}`}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") setOpenFlexChamp(null);
                    }}
                    className={`popover-enter absolute ${
                      isOpp ? "right-0" : "left-0"
                    } ${
                      slotOrderIdx >= 3 ? "bottom-[calc(100%+4px)]" : "top-[calc(100%+4px)]"
                    } z-50 w-max max-w-[300px] rounded-xl border border-[#CBD5E1] bg-white p-2.5 shadow-[0_18px_44px_-12px_rgba(14,16,20,0.32)] text-left`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5 text-[12px] font-bold uppercase tracking-wider text-[#64748B]">
                      <span className="truncate">Lane Swap · {ch}</span>
                      {resolved?.manualOverride && (
                        <span className="inline-flex items-center gap-0.5 text-[#6D28D9] shrink-0">
                          <ArrowLeftRight className="h-2.5 w-2.5" />
                          <span>Swapped</span>
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {ROLES.map((r) => {
                        const isActive = displayRole === r;
                        const isViable = Boolean(resolved?.viableRoles.includes(r));
                        const rolePlayer = activeLineup?.[r]?.player_name;
                        const occupiedBy = resolvedPicks.find(
                          (rp) => rp.champion !== ch && rp.primaryRole === r
                        )?.champion;
                        return (
                          <button
                            key={r}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isActive}
                            title={
                              occupiedBy
                                ? `Swap ${ch} → ${roleLabel(r, locale)} (${rolePlayer ?? r}) ⇄ ${occupiedBy}`
                                : `Move ${ch} to ${roleLabel(r, locale)}${rolePlayer ? ` (${rolePlayer})` : ""}`
                            }
                            onClick={() => {
                              onSetFlexRole(ch, r);
                              setOpenFlexChamp(null);
                            }}
                            className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[12px] font-bold uppercase cursor-pointer ${
                              isActive
                                ? "border-[#6D28D9] bg-[#6D28D9] text-white"
                                : isViable
                                  ? "border-[#CBD5E1] bg-[#F8F9FB] text-[#0F172A] hover:border-[#6D28D9] hover:bg-[#F5F3FF] hover:text-[#6D28D9]"
                                  : "border-[#E2E5EC] bg-white text-[#64748B] hover:border-[#6D28D9] hover:bg-[#F5F3FF] hover:text-[#6D28D9]"
                            }`}
                          >
                            {roleLabel(r, locale)}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSetFlexRole(ch, null);
                          setOpenFlexChamp(null);
                        }}
                        title="Reset to automatic role solver"
                        className={`tactical-btn rounded-lg border px-2 py-1 font-mono text-[12px] font-bold cursor-pointer ${
                          !resolved?.manualOverride
                            ? "border-[#CBD5E1] bg-[#EEF0F4] text-[#475569]"
                            : "border-[#E2E5EC] bg-white text-[#475569] hover:border-[#0F172A] hover:text-[#0F172A]"
                        }`}
                      >
                        Auto
                      </button>
                    </div>
                  </div>
                )}

                {/* Expandable GRID Pick Intel Popover (Player Stats + Hero H2H + Film Room) */}
                {isIntelOpen && ch && starterForRole && (
                  <div
                    role="dialog"
                    data-testid={`pick-intel-popover-${side}-${slotOrderIdx}`}
                    aria-label={`${starterForRole.player_name} on ${ch} intel`}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") setOpenIntelChamp(null);
                    }}
                    className={`popover-enter absolute ${
                      isOpp ? "right-0" : "left-0"
                    } ${
                      slotOrderIdx >= 3 ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"
                    } z-50 w-[308px] sm:w-[328px] rounded-2xl border border-[#CBD5E1] bg-white p-3.5 shadow-[0_24px_56px_-14px_rgba(14,16,20,0.34)] text-left text-[#0F172A] space-y-2.5 cursor-default`}
                  >
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar
                          name={ch}
                          ddKey={model.champions[ch]?.dd_key}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-display text-[13.5px] font-bold text-[#0F172A] truncate">
                              {starterForRole.player_name}
                            </span>
                            <span className="rounded bg-[#F1F5F9] border border-[#E2E5EC] px-1.5 py-px font-mono text-[12px] font-bold uppercase text-[#475569]">
                              {roleLabel(displayRole, locale)}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#64748B] truncate">
                            on <strong className="text-[#0F172A]">{ch}</strong> · {team.team_name}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Close intel"
                        onClick={() => setOpenIntelChamp(null)}
                        className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* 1. Player + Champion GRID Record */}
                    {poolHit && poolHit.games > 0 ? (
                      <div className="rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] p-2.5 space-y-2 tabular-nums">
                        <div className="grid grid-cols-4 gap-1.5 text-center">
                          <div>
                            <div className="text-[12px] text-[#64748B]">Record</div>
                            <div
                              className={`font-mono text-[12px] font-bold ${
                                poolHit.raw_wr >= 0.55
                                  ? "text-[#047857]"
                                  : poolHit.raw_wr < 0.45 && poolHit.games >= 3
                                    ? "text-[#B45309]"
                                    : "text-[#0F172A]"
                              }`}
                            >
                              {poolHit.wins}W–{poolHit.games - poolHit.wins}L
                            </div>
                            <div className="font-mono text-[12px] text-[#64748B]">
                              {poolHit.games >= MIN_GAMES_FOR_WR_PCT ? `${Math.round(poolHit.raw_wr * 100)}%` : poolTierLabel(poolHit.games)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[12px] text-[#64748B]">KDA</div>
                            <div className="font-mono text-[12px] font-bold text-[#0F172A]">
                              {poolHit.avg_kda != null ? poolHit.avg_kda.toFixed(2) : "—"}
                            </div>
                            <div className="font-mono text-[12px] text-[#64748B]">
                              {poolHit.games} {poolHit.games === 1 ? "game" : "games"} pro
                            </div>
                          </div>
                          <div>
                            <div className="text-[12px] text-[#64748B]">KP%</div>
                            <div className="font-mono text-[12px] font-bold text-[#0F172A]">
                              {poolHit.avg_kp != null ? `${Math.round(poolHit.avg_kp)}%` : "—"}
                            </div>
                            <div className="font-mono text-[12px] text-[#64748B]">kill share</div>
                          </div>
                          <div>
                            <div className="text-[12px] text-[#64748B]">GD@14m</div>
                            <div
                              className={`font-mono text-[12px] font-bold ${
                                (poolHit.avg_gd14 ?? 0) >= 0 ? "text-[#047857]" : "text-[#DC2626]"
                              }`}
                            >
                              {poolHit.avg_gd14 != null
                                ? `${poolHit.avg_gd14 >= 0 ? "+" : ""}${Math.round(poolHit.avg_gd14)}`
                                : "—"}
                            </div>
                            <div className="font-mono text-[12px] text-[#64748B]">gold diff</div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#E2E5EC] pt-1.5 text-[12px] text-[#475569]">
                          <span className="font-mono">
                            Draft order: <strong>{poolHit.blind_p1 ?? 0}</strong> Blind (P1) ·{" "}
                            <strong>{poolHit.counter_p2 ?? 0}</strong> Counter (P2)
                          </span>
                          {poolHit.hot_streak && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-px font-semibold text-[#B45309]">
                              <Flame className="h-2.5 w-2.5" />
                              Hot
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-2 space-y-1">
                        <div className="text-[12px] font-bold text-[#B45309]">
                          {poolHit?.coachReady ? `${ch}: ${poolRecordLabel(poolHit)}` : `0 pro games on ${ch} (First-time / Pocket)`}
                        </div>
                        <div className="font-mono text-[12px] text-[#92400E] tabular-nums">
                          {starterForRole.player_name} season: {starterForRole.games} {starterForRole.games === 1 ? "game" : "games"}
                          {starterForRole.games >= MIN_GAMES_FOR_WR_PCT ? ` · ${Math.round(starterForRole.win_rate * 100)}% WR` : ""}
                          {starterForRole.avg_kda != null
                            ? ` · KDA ${starterForRole.avg_kda.toFixed(2)}`
                            : ""}{" "}
                          · {comfortCountLabel(starterForRole)}
                        </div>
                      </div>
                    )}

                    {/* 2. Matchup vs Opposing Lane (Champ H2H + Season Player Comparison) */}
                    {opposingChamp && laneRead && (
                      <div className="rounded-xl border border-[#E2E5EC] bg-[#F8F9FB] p-2.5 space-y-1.5 text-[12px] tabular-nums">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-bold text-[#0F172A]">
                            <Swords className="h-3 w-3 text-[#1D4ED8]" />
                            <span>
                              {ch} vs {opposingChamp}
                            </span>
                          </span>
                          {laneRead.directPro && laneRead.directPro.games >= 1 ? (
                            <span className="font-mono text-[12px] font-semibold text-[#475569]">
                              {laneRead.directPro.games} pro H2H
                            </span>
                          ) : (
                            <span className="font-mono text-[12px] text-[#64748B]">
                              Prio {isOpp ? laneRead.oppEarlyPrio : laneRead.ourEarlyPrio}/3 vs{" "}
                              {isOpp ? laneRead.ourEarlyPrio : laneRead.oppEarlyPrio}/3
                            </span>
                          )}
                        </div>

                        {laneRead.directPro && laneRead.directPro.games >= 1 ? (
                          <div className="flex items-center justify-between gap-2 font-mono text-[12px]">
                            <span className="text-[#475569]">GRID Pro H2H</span>
                            <span className="font-bold">
                              {laneRead.directPro.avgGd14 !== null && (() => {
                                const gd = isOpp
                                  ? -laneRead.directPro.avgGd14
                                  : laneRead.directPro.avgGd14;
                                return (
                                  <span
                                    className={gd >= 0 ? "text-[#047857]" : "text-[#DC2626]"}
                                  >
                                    {gd >= 0 ? "+" : ""}
                                    {gd}g @14m
                                  </span>
                                );
                              })()}
                              {(() => {
                                const edge = isOpp
                                  ? -laneRead.directPro.eloEdgePp
                                  : laneRead.directPro.eloEdgePp;
                                return (
                                  <span
                                    className={`ml-2 ${
                                      edge >= 0 ? "text-[#1D4ED8]" : "text-[#DC2626]"
                                    }`}
                                  >
                                    {edge >= 0 ? "+" : ""}
                                    {edge.toFixed(1)}
                                    <Pp />
                                  </span>
                                );
                              })()}
                            </span>
                          </div>
                        ) : (
                          <div className="text-[12px] text-[#475569]">
                            No direct pro sample — Scaling{" "}
                            <strong className="font-mono">
                              {isOpp ? laneRead.oppScaling : laneRead.ourScaling}/3
                            </strong>{" "}
                            vs{" "}
                            <strong className="font-mono">
                              {isOpp ? laneRead.ourScaling : laneRead.oppScaling}/3
                            </strong>
                            .
                          </div>
                        )}

                        {oppStarterForRole && (
                          <div className="border-t border-[#E2E5EC] pt-1.5 space-y-0.5 font-mono text-[12px] text-[#475569]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-sans font-semibold text-[#0F172A]">
                                {starterForRole.player_name} ({team.team_name.split(" ")[0]})
                              </span>
                              <span>
                                {Math.round(starterForRole.win_rate * 100)}%
                                {starterForRole.avg_kda != null
                                  ? ` · KDA ${starterForRole.avg_kda.toFixed(1)}`
                                  : ""}
                                {starterForRole.avg_gd14 != null
                                  ? ` · GD14 ${starterForRole.avg_gd14 >= 0 ? "+" : ""}${Math.round(starterForRole.avg_gd14)}`
                                  : ""}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-sans font-semibold text-[#64748B]">
                                {oppStarterForRole.player_name} ({oppTeam?.team_name.split(" ")[0] ?? "Opp"})
                              </span>
                              <span>
                                {Math.round(oppStarterForRole.win_rate * 100)}%
                                {oppStarterForRole.avg_kda != null
                                  ? ` · KDA ${oppStarterForRole.avg_kda.toFixed(1)}`
                                  : ""}
                                {oppStarterForRole.avg_gd14 != null
                                  ? ` · GD14 ${oppStarterForRole.avg_gd14 >= 0 ? "+" : ""}${Math.round(oppStarterForRole.avg_gd14)}`
                                  : ""}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 3. One-Click GRID Film Room Evidence Button */}
                    {onOpenFilmRoom && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenIntelChamp(null);
                          onOpenFilmRoom(
                            poolHit && poolHit.games > 0
                              ? {
                                  champion: ch,
                                  teamId: team.team_id,
                                  teamName: team.team_name,
                                  playerId: starterForRole.player_id,
                                  playerName: starterForRole.player_name,
                                  role: displayRole,
                                }
                              : {
                                  champion: ch,
                                  role: displayRole,
                                }
                          );
                        }}
                        className="tactical-btn w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-[12px] font-bold text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer"
                      >
                        <Film className="h-3.5 w-3.5" />
                        <span>
                          {poolHit && poolHit.games > 0
                            ? `View ${starterForRole.player_name} ${ch} GRID Film (${poolHit.games} ${poolHit.games === 1 ? "game" : "games"}) →`
                            : `Browse Pro ${ch} GRID Film →`}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Grouped Chronological [B1-B3] | [B4-B5] Bans (consistent left-to-right Phase 1 -> Phase 2 on both sides) */}
        <div className="pt-2 border-t border-[#EEF0F4] space-y-1.5">
          <div className={`text-[12px] font-bold uppercase tracking-wider text-[#64748B] ${isOpp ? "text-right" : ""}`}>
            BANS · P1 (1–3) | P2 (4–5)
          </div>
          <div className="flex items-center gap-1.5">
            <div className="grid flex-1 grid-cols-3 gap-1.5">
              {banSlots.slice(0, 3).map(({ s, i }) => renderBanTile(s, i))}
            </div>
            <div className="h-9 w-[1px] bg-[#E2E5EC]" />
            <div className="grid w-[39%] grid-cols-2 gap-1.5">
              {banSlots.slice(3, 5).map(({ s, i }) => renderBanTile(s, i))}
            </div>
          </div>
        </div>

        {compFooter}
      </div>
    </div>
  );
});
