/// <reference lib="webworker" />

import {
  computeScrimPrescription,
  simulateBo5PoolErosion,
  type Bo5PoolErosionReport,
  type ScrimPrescriptionReport,
} from "./draft-engine";
import {
  computePlayerPoolStressDelta,
  type PlayerPoolStressDelta,
} from "./coach/pool-overrides";
import type { DraftModelBundle, PlayerProfile, Role, SeriesFormat, TeamDossier } from "./types";

export type SlimWorkerTeam = Pick<
  TeamDossier,
  "team_id" | "team_name" | "elo" | "tier" | "recent_form_wr" | "active_lineup"
>;

export interface Bo5ErosionWorkerRequest {
  kind?: "erosion";
  id: number;
  ourTeam: SlimWorkerTeam;
  oppTeam: SlimWorkerTeam;
  ourLineupOverride: Record<Role, PlayerProfile>;
  oppLineupOverride: Record<Role, PlayerProfile>;
  /** Sent once per Worker lifecycle; cached in worker memory to skip 710 KB structured clones on subsequent updates! */
  model?: DraftModelBundle;
  simulations: number;
  format?: SeriesFormat;
  excludedChampions?: string[];
}

export interface PlayerStressDeltaWorkerRequest {
  kind: "stress_delta";
  id: number;
  side: "our" | "opp";
  role: Role;
  ourTeam: SlimWorkerTeam;
  oppTeam: SlimWorkerTeam;
  baselineOurLineup: Record<Role, PlayerProfile>;
  currentOurLineup: Record<Role, PlayerProfile>;
  baselineOppLineup: Record<Role, PlayerProfile>;
  currentOppLineup: Record<Role, PlayerProfile>;
  format: SeriesFormat;
  model?: DraftModelBundle;
  simulations: number;
}

export interface Bo5ErosionWorkerResponse {
  kind?: "erosion";
  id: number;
  erosion: Bo5PoolErosionReport;
  prescription: ScrimPrescriptionReport;
}

export interface PlayerStressDeltaWorkerResponse {
  kind: "stress_delta";
  id: number;
  stressDelta: PlayerPoolStressDelta;
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;
let cachedModel: DraftModelBundle | null = null;
const erosionCache = new Map<string, Bo5PoolErosionReport>();

workerScope.onmessage = (
  event: MessageEvent<Bo5ErosionWorkerRequest | PlayerStressDeltaWorkerRequest>
) => {
  const data = event.data;
  if (data.model) {
    cachedModel = data.model;
    erosionCache.clear();
  }
  const activeModel = data.model ?? cachedModel;
  if (!activeModel) return;

  if (data.kind === "stress_delta") {
    const stressDelta = computePlayerPoolStressDelta({
      side: data.side,
      role: data.role,
      ourTeam: data.ourTeam as TeamDossier,
      oppTeam: data.oppTeam as TeamDossier,
      baselineOurLineup: data.baselineOurLineup,
      currentOurLineup: data.currentOurLineup,
      baselineOppLineup: data.baselineOppLineup,
      currentOppLineup: data.currentOppLineup,
      format: data.format,
      model: activeModel,
      simulations: data.simulations,
    });
    const res: PlayerStressDeltaWorkerResponse = {
      kind: "stress_delta",
      id: data.id,
      stressDelta,
    };
    workerScope.postMessage(res);
    return;
  }

  const {
    id,
    ourTeam,
    oppTeam,
    ourLineupOverride,
    oppLineupOverride,
    simulations,
    format = "bo5",
    excludedChampions,
  } = data;

  const rosterKey = (ln: Record<Role, PlayerProfile>) =>
    (["top", "jungle", "mid", "bot", "support"] as const)
      .map((r) => {
        const pl = ln[r];
        const poolSig = (pl?.pool ?? [])
          .map((p) => `${p.champion}:${p.games}:${p.wins}:${p.coachReady ?? ""}`)
          .join(",");
        const vetoSig = (pl?.vetoed_champions ?? []).slice().sort().join(",");
        return `${pl?.player_id ?? ""}:${poolSig}:v=${vetoSig}`;
      })
      .join("|");
  const cacheKey = `${format}:${ourTeam.team_id}:${oppTeam.team_id}:${rosterKey(ourLineupOverride)}:${rosterKey(oppLineupOverride)}:${simulations}`;

  let erosion = erosionCache.get(cacheKey);
  if (!erosion) {
    erosion = simulateBo5PoolErosion({
      ourTeam: ourTeam as TeamDossier,
      oppTeam: oppTeam as TeamDossier,
      ourLineupOverride,
      oppLineupOverride,
      model: activeModel,
      simulations,
      format,
    });
    if (erosionCache.size >= 12) {
      const oldestKey = erosionCache.keys().next().value;
      if (oldestKey) erosionCache.delete(oldestKey);
    }
    erosionCache.set(cacheKey, erosion);
  }

  const prescription = computeScrimPrescription({
    ourTeam: ourTeam as TeamDossier,
    oppTeam: oppTeam as TeamDossier,
    ourLineupOverride,
    oppLineupOverride,
    model: activeModel,
    simulations,
    format,
    excludedChampions:
      excludedChampions && excludedChampions.length > 0
        ? new Set(excludedChampions)
        : undefined,
    precomputedBaseline: erosion,
  });
  const payload: Bo5ErosionWorkerResponse = { id, erosion, prescription };
  workerScope.postMessage(payload);
};
