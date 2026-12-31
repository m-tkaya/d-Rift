"use client";

import React, { memo } from "react";
import { PickColumn } from "./cockpit/PickColumn";
import type { LaneMatchupRead } from "@/lib/pro-coach";
import type { ResolvedPickRole } from "@/lib/draft-engine";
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

export interface LiveDraftRosterColumnProps {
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

/**
 * Modular Live Draft Roster Column (Workstream 3.4 & Workstream 4).
 * Displays all 5 lanes with locked splash picks OR compact open-slot mini comfort pools
 * (crossed-out when burned/banned), plus 1-click player names opening PlayerPoolDrawer live.
 */
export const LiveDraftRosterColumn = memo(function LiveDraftRosterColumn(
  props: LiveDraftRosterColumnProps
) {
  return <PickColumn {...props} />;
});
